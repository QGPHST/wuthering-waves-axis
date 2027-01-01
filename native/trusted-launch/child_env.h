#pragma once
#include <windows.h>
#include <shlobj.h>
#include <algorithm>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

namespace wwaxis::trust {
namespace child_env_detail {
inline void check(bool ok,const char* why) { if(!ok) throw std::runtime_error(why); }
inline std::wstring known(REFKNOWNFOLDERID id) {
    PWSTR p=nullptr;
    const HRESULT hr=SHGetKnownFolderPath(id,KF_FLAG_DONT_VERIFY,nullptr,&p);
    if (FAILED(hr) || !p || !*p) {
        CoTaskMemFree(p); throw std::runtime_error("cannot identify current user data folders");
    }
    std::wstring result(p); CoTaskMemFree(p); return result;
}
inline std::wstring fixed_directory(UINT (WINAPI* get)(LPWSTR,UINT)) {
    wchar_t path[MAX_PATH]{};
    const UINT n=get(path,MAX_PATH);
    check(n && n<MAX_PATH,"cannot identify Windows directory");
    return std::wstring(path,n);
}

}
inline std::vector<wchar_t> protected_child_environment(const std::wstring& temp,const std::wstring& launcher={}) {
    using namespace child_env_detail;
    const auto win=fixed_directory(GetWindowsDirectoryW);
    const auto system=fixed_directory(GetSystemDirectoryW);
#ifdef _WIN64
    check(!system.empty(),"system directory unavailable");
#else
    throw std::runtime_error("portable launcher must be x64");
#endif
    const auto profile=known(FOLDERID_Profile);
    const auto roaming=known(FOLDERID_RoamingAppData);
    const auto local=known(FOLDERID_LocalAppData);
    // Do not inherit arbitrary NODE/ELECTRON options, debug hooks, user PATH,
    // TEMP, current directory, cloud/debug environment, or executable names.
    // User folders retain their actual running-account meaning, not workspace.
    std::vector<std::wstring> entries{
        L"SystemRoot="+win, L"WINDIR="+win, L"PATH="+system,
        L"APPDATA="+roaming, L"LOCALAPPDATA="+local, L"USERPROFILE="+profile,
        L"HOME="+profile, L"TEMP="+temp, L"TMP="+temp
    };
    if (!launcher.empty()) {
        const auto sep=launcher.find_last_of(L"\\/");
        check(sep!=std::wstring::npos,"cannot identify launcher directory");
        entries.emplace_back(L"PORTABLE_EXECUTABLE_DIR="+launcher.substr(0,sep));
        entries.emplace_back(L"PORTABLE_EXECUTABLE_FILE="+launcher);
        entries.emplace_back(L"PORTABLE_EXECUTABLE_APP_FILENAME=WWAxis");
    }
    // Preserve locale and username only; these cannot direct a code path.
    for (const wchar_t* name : { L"LANG",L"LC_ALL",L"LC_CTYPE",L"USERNAME" }) {
        wchar_t val[256]{};
        const DWORD n=GetEnvironmentVariableW(name,val,DWORD(std::size(val)));
        if (n && n<std::size(val)) entries.emplace_back(std::wstring(name)+L"="+std::wstring(val,n));
    }
    std::sort(entries.begin(),entries.end(),[](const auto& a,const auto& b) {
        return CompareStringOrdinal(a.c_str(),-1,b.c_str(),-1,TRUE)==CSTR_LESS_THAN;
    });
    std::vector<wchar_t> env;
    for (const auto& s : entries) { env.insert(env.end(),s.begin(),s.end()); env.push_back(L'\0'); }
    env.push_back(L'\0'); return env;
}

}
