#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <bcrypt.h>
#include <tlhelp32.h>
#include <filesystem>
#include <string>
#include <array>
#include <stdexcept>
#include <iostream>
#include <limits>
#include "secure_store.h"
#include "child_env.h"
#pragma comment(lib, "bcrypt.lib")

namespace {
using namespace wwaxis::trust;
namespace fs = std::filesystem;
struct Handle {
  HANDLE value;
  explicit Handle(HANDLE h) : value(h) {
    if (!h || h == INVALID_HANDLE_VALUE) throw std::runtime_error("handle");
  }
  ~Handle() { CloseHandle(value); }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
};
void demand(bool ok) { if (!ok) throw std::runtime_error("update bridge refused"); }
std::wstring image(HANDLE process) {
  std::wstring p(32768, L'\0');
  DWORD n = static_cast<DWORD>(p.size());
  demand(QueryFullProcessImageNameW(process, 0, p.data(), &n));
  p.resize(n); return p;
}
DWORD actual_parent() {
  Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
  PROCESSENTRY32W entry{}; entry.dwSize = sizeof(entry);
  demand(Process32FirstW(snapshot.value, &entry));
  do { if (entry.th32ProcessID == GetCurrentProcessId()) return entry.th32ParentProcessID; }
  while (Process32NextW(snapshot.value, &entry));
  throw std::runtime_error("parent absent");
}
bool same(const std::wstring& a, const std::wstring& b) {
  return CompareStringOrdinal(a.c_str(), -1, b.c_str(), -1, TRUE) == CSTR_EQUAL;
}
unsigned long long number(const std::wstring& s) {
  demand(!s.empty() && s.find_first_not_of(L"0123456789") == std::wstring::npos);
  return std::stoull(s);
}
std::array<unsigned char,64> digest(const std::wstring& s) {
  demand(s.size() == 128);
  std::array<unsigned char,64> out{};
  auto nibble = [](wchar_t c)->unsigned {
    if (c >= L'0' && c <= L'9') return c-L'0';
    if (c >= L'a' && c <= L'f') return c-L'a'+10;
    throw std::runtime_error("digest");
  };
  for(size_t i=0;i<out.size();++i) out[i]=static_cast<unsigned char>((nibble(s[2*i])<<4)|nibble(s[2*i+1]));
  return out;
}
struct Hash {
  BCRYPT_ALG_HANDLE alg{}; BCRYPT_HASH_HANDLE hash{};
  ~Hash() { if(hash) BCryptDestroyHash(hash); if(alg) BCryptCloseAlgorithmProvider(alg,0); }
  void init() {
    demand(BCryptOpenAlgorithmProvider(&alg,BCRYPT_SHA512_ALGORITHM,nullptr,0)>=0);
    demand(BCryptCreateHash(alg,&hash,nullptr,0,nullptr,0,0)>=0);
  }
  void add(unsigned char* p,DWORD n) { demand(BCryptHashData(hash,p,n,0)>=0); }
  std::array<unsigned char,64> finish() {
    std::array<unsigned char,64> b{};
    demand(BCryptFinishHash(hash,b.data(),static_cast<ULONG>(b.size()),0)>=0); return b;
  }
};
void local_file(const std::wstring& p) {
  demand(p.size()>3 && p[1]==L':' && p[2]==L'\\' && p.find(L':',2)==std::wstring::npos);
  demand(GetDriveTypeW(p.substr(0,3).c_str())==DRIVE_FIXED);
}
void copy_verified(const std::wstring& source,const std::wstring& target,
                   unsigned long long size) {
  local_file(source);
  Handle from(CreateFileW(source.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
                         OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr));
  BY_HANDLE_FILE_INFORMATION info{};
  demand(GetFileType(from.value)==FILE_TYPE_DISK && GetFileInformationByHandle(from.value,&info));
  demand(!(info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY)));
  LARGE_INTEGER length{}; demand(GetFileSizeEx(from.value,&length) && length.QuadPart>=0 &&
                                 static_cast<unsigned long long>(length.QuadPart)==size);
  copy_file_new(target,from.value);
}
void verify_staged(const std::wstring& target, unsigned long long size,
                   const std::array<unsigned char,64>& expected) {
  Handle file(CreateFileW(target.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_SEQUENTIAL_SCAN,nullptr));
  Hash sha;sha.init();std::array<unsigned char,65536> block{};unsigned long long total=0;
  for(;;) { DWORD n=0; demand(ReadFile(file.value,block.data(),static_cast<DWORD>(block.size()),&n,nullptr));
    if(!n) break; demand(total<=size && n<=size-total); sha.add(block.data(),n);total+=n; }
  demand(total==size && sha.finish()==expected);
}
}
int wmain(int argc,wchar_t** argv) {
  using namespace wwaxis::trust;
  bool accepted=false;
  try {
    demand(SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_APPLICATION_DIR));
    demand(argc==5);
    const auto self=image(GetCurrentProcess());
    demand(same(fs::path(self).filename().wstring(),L"wwaxis-update-bridge.exe"));
    const auto parentPid=actual_parent();
    const auto pid=number(argv[4]); demand(pid==parentPid);
    Handle parent(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,parentPid));
    // Hold the parent object and reject a recycled PID before consuming the request.
    FILETIME parentCreated{}, childCreated{}, exited{}, kernel{}, user{};
    demand(GetProcessTimes(parent.value,&parentCreated,&exited,&kernel,&user));
    demand(GetProcessTimes(GetCurrentProcess(),&childCreated,&exited,&kernel,&user));
    demand(CompareFileTime(&parentCreated,&childCreated)<=0 &&
           WaitForSingleObject(parent.value,0)==WAIT_TIMEOUT);
    const auto parentImage=image(parent.value);
    demand(same(fs::path(parentImage).filename().wstring(),L"WWAxis.exe"));
    const auto expectedSelf=(fs::path(parentImage).parent_path()/L"resources"/L"trusted-launch"/L"wwaxis-update-bridge.exe").wstring();
    demand(same(self,expectedSelf));
    auto parentPin=pin_internal_image(parentImage); auto selfPin=pin_internal_image(self);
    const auto size=number(argv[2]); demand(size>0 && size<=8ULL*1024*1024*1024);
    const auto sha=digest(argv[3]);
    Workspace ws(L"update");
    const auto target=(fs::path(ws.path())/L"WWAxis-update-setup.exe").wstring();
    const auto temp=(fs::path(ws.path())/L"temp").wstring();
    ensure_child_directory(temp);
    copy_verified(argv[1],target,size);
    auto stagedPin=pin_file(target);
    verify_staged(target,size,sha);
    std::cout<<"READY"<<std::endl;
    std::string line;
    demand(std::getline(std::cin,line) && line=="GO" && WaitForSingleObject(parent.value,0)==WAIT_TIMEOUT);
    auto environment=wwaxis::trust::protected_child_environment(temp);
    // Exact flags must be implemented by the controlled installer. No shell/elevate fallback.
    std::wstring cmd=L"\""+target+L"\" /S /force-run";
    STARTUPINFOW si{}; si.cb=sizeof(si); PROCESS_INFORMATION pi{};
    demand(CreateProcessW(target.c_str(),cmd.data(),nullptr,nullptr,FALSE,CREATE_UNICODE_ENVIRONMENT,environment.data(),ws.path().c_str(),&si,&pi));
    accepted=true;
    Handle child(pi.hProcess); Handle thread(pi.hThread);
    std::cout<<"ACCEPTED"<<std::endl;
    // Do not remove staged payload while installer can still use it.
    if (WaitForSingleObject(child.value,INFINITE)!=WAIT_OBJECT_0) { ws.abandon(); return 1; }
    DWORD result=1; demand(GetExitCodeProcess(child.value,&result)); return result==0?0:1;
  } catch(...) { if(!accepted) std::cout<<"REFUSED"<<std::endl; std::cerr<<"Protected update handoff refused"<<std::endl; return 1; }
}
