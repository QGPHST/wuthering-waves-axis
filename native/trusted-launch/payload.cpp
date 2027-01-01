#define WIN32_LEAN_AND_MEAN
#include "payload.h"
#include "secure_store.h"
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <cwchar>
#include <utility>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

namespace wwaxis::trust {
namespace {
struct Cursor {
    const unsigned char* p;
    size_t n;
    const unsigned char* take(size_t count) {
        if (count > n) throw std::runtime_error("truncated payload");
        const auto* ret = p; p += count; n -= count; return ret;
    }
    uint32_t u32() {
        const auto* b = take(4);
        return uint32_t(b[0]) | (uint32_t(b[1]) << 8) | (uint32_t(b[2]) << 16) | (uint32_t(b[3]) << 24);
    }
    uint64_t u64() { const auto lo = u32(); return uint64_t(lo) | (uint64_t(u32()) << 32); }
};
struct CaseLess {
    bool operator()(const std::wstring& a, const std::wstring& b) const {
        const int ret = CompareStringOrdinal(a.c_str(), int(a.size()), b.c_str(), int(b.size()), TRUE);
        if (!ret) throw std::runtime_error("path comparison failed");
        return ret == CSTR_LESS_THAN;
    }
};
bool equal(const std::wstring& a, const std::wstring& b) {
    CaseLess less;
    return !less(a,b) && !less(b,a);
}
void component(const std::wstring& p) {
    if (p.empty() || p == L"." || p == L".." || p.size() > 255 || p.back() == L'.' || p.back() == L' ')
        throw std::runtime_error("invalid payload path component");
    for (const wchar_t ch : p)
        if (ch < 32 || ch == 127 || std::wcschr(L"<>:\"\\|?*~", ch)) throw std::runtime_error("invalid payload filename");
    const auto stem = p.substr(0,p.find(L'.'));
    for (const wchar_t* special : { L"CON", L"PRN", L"AUX", L"NUL", L"CONIN$", L"CONOUT$" })
        if (equal(stem,special)) throw std::runtime_error("DOS device filename");
    if (stem.size() == 4 && (equal(stem.substr(0,3),L"COM") || equal(stem.substr(0,3),L"LPT"))
        && std::wcschr(L"0123456789\u00b9\u00b2\u00b3",stem[3]))
        throw std::runtime_error("DOS device filename");
}
std::wstring decode_path(const unsigned char* b, uint32_t n) {
    if (!n || n > 2048 || std::memchr(b,0,n)) throw std::runtime_error("invalid payload path length");
    const auto* chars = reinterpret_cast<const char*>(b);
    const int len = MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,chars,int(n),nullptr,0);
    if (len <= 0) throw std::runtime_error("invalid UTF-8 payload path");
    std::wstring path(size_t(len),L'\0');
    if (MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,chars,int(n),path.data(),len) != len)
        throw std::runtime_error("invalid UTF-8 payload path");
    size_t from = 0;
    for (;;) {
        const size_t slash = path.find(L'/',from);
        component(path.substr(from,slash == std::wstring::npos ? slash : slash-from));
        if (slash == std::wstring::npos) break;
        from = slash+1;
    }
    std::replace(path.begin(),path.end(),L'/',L'\\');
    return path;
}
struct Record { std::wstring path; const unsigned char* data; size_t size; };
}
std::vector<std::wstring> extract_payload(HMODULE image, const std::wstring& root, void(*progress)(uint32_t,uint32_t)) {
    require_protected_directory(root);
    if (!image) throw std::runtime_error("missing trusted image");
    HRSRC found = FindResourceW(image,MAKEINTRESOURCEW(101),MAKEINTRESOURCEW(10));
    if (!found) throw std::runtime_error("missing embedded payload");
    const DWORD bytes = SizeofResource(image,found);
    const HGLOBAL h = LoadResource(image,found);
    const auto* raw = h ? static_cast<const unsigned char*>(LockResource(h)) : nullptr;
    if (!raw || bytes < 12 || bytes > 0x60000000u) throw std::runtime_error("invalid embedded payload size");
    Cursor c{raw,bytes};
    if (memcmp(c.take(8),"WWAXPAY1",8)) throw std::runtime_error("invalid embedded payload format");
    const uint32_t count = c.u32();
    if (!count || count > 100000) throw std::runtime_error("invalid embedded payload count");
    std::vector<Record> files;
    std::map<std::wstring,bool,CaseLess> nodes; // false: directory, true: file
    files.reserve(count);
    for (uint32_t i = 0; i < count; ++i) {
        const uint32_t pathBytes = c.u32();
        const uint64_t dataBytes = c.u64();
        auto path = decode_path(c.take(pathBytes),pathBytes);
        if (dataBytes > c.n) throw std::runtime_error("invalid embedded file length");
        const auto* data = c.take(static_cast<size_t>(dataBytes));
        // Require Windows normal-path semantics; no implicit long path conversion.
        if (root.size() + 1 + path.size() >= MAX_PATH - 1)
            throw std::runtime_error("payload path too long");
        size_t pos = 0;
        while ((pos = path.find(L'\\',pos)) != std::wstring::npos) {
            auto dir = path.substr(0,pos++);
            auto [it,inserted] = nodes.emplace(dir,false);
            if (!inserted && (it->second || it->first != dir)) throw std::runtime_error("payload directory conflict");
        }
        if (!nodes.emplace(path,true).second) throw std::runtime_error("duplicate payload file or directory");
        files.push_back({std::move(path),data,static_cast<size_t>(dataBytes)});
    }
    if (c.n) throw std::runtime_error("trailing embedded payload bytes");
    // Both protected roles are mandatory, with the exact path spelling used below.
    for(const auto* role : {L"WWAxis.exe",L"resources\\trusted-launch\\wwaxis-update-bridge.exe"}) {
        const auto it=nodes.find(role);
        if(it==nodes.end() || !it->second || it->first!=role)
            throw std::runtime_error("missing or noncanonical internal image");
    }
    // Directory paths before children, since a parent sorts before its suffix.
    for (const auto& node : nodes)
        if (!node.second) ensure_child_directory(root + L"\\" + node.first);
    uint32_t done = 0;
    for (const auto& f : files) {
        const auto target=root + L"\\" + f.path;
        if(f.path==L"WWAxis.exe" || f.path==L"resources\\trusted-launch\\wwaxis-update-bridge.exe")
            create_internal_image(target,f.data,f.size);
        else
            create_file_new(target,f.data,f.size);
        if (progress) progress(++done,count);
    }
    require_protected_directory(root);
    std::vector<std::wstring> validatedPaths;
    validatedPaths.reserve(files.size());
    for (auto& f : files) validatedPaths.push_back(std::move(f.path));
    return validatedPaths;
}
}
