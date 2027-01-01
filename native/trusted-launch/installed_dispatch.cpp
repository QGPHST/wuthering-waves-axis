#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <string>
#include <stdexcept>
#include "secure_store.h"
#include "child_env.h"
#include "install_registration.h"

namespace {
struct Handle {
    HANDLE h{};
    explicit Handle(HANDLE value=nullptr):h(value){}
    ~Handle(){if(h && h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
    Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;
};
void check(bool ok,const char* error){if(!ok)throw std::runtime_error(error);}
std::wstring module_path(){
    std::wstring p(32768,L'\0');
    const auto n=GetModuleFileNameW(nullptr,p.data(),static_cast<DWORD>(p.size()));
    check(n && n<p.size(),"cannot identify machine entry");p.resize(n);return p;
}
std::wstring arguments(){
    int count=0;auto argv=CommandLineToArgvW(GetCommandLineW(),&count);
    check(argv!=nullptr,"cannot parse args");std::wstring out;
    try{
        for(int i=1;i<count;i++){
            std::wstring arg=argv[i];
            check(arg==L"--disable-gpu" || arg==L"--ww-compat-gpu" ||
                  arg==L"--disable-gpu-rasterization" || arg==L"--ww-low-gpu-mem",
                  "unsupported machine entry arguments");
            out+=L" "+arg;
        }
    }catch(...){LocalFree(argv);throw;}
    LocalFree(argv);return out;
}
DWORD dispatch(){
    check(SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)!=FALSE,"unsafe DLL search");
    auto root=wwaxis::trust::program_files()+L"\\WWAxis";
    auto self=root+L"\\WWAxisStart.exe";
    check(_wcsicmp(module_path().c_str(),self.c_str())==0,"machine entry path mismatch");
    auto stable=wwaxis::trust::pin_directory(root);
    auto self_guard=wwaxis::trust::pin_file(self);
    auto args=arguments();
    auto generation=wwaxis::install::registered_generation();
    check(!generation.empty(),"no trusted installed generation");
    auto generation_guard=wwaxis::trust::pin_directory(generation);
    auto target=generation+L"\\InstalledLaunch.exe";
    auto launcher=wwaxis::trust::pin_file(target);
    // Registry is read-only, no install/uninstall mutex held across launch.
    // A concurrently changed registration is refused rather than guessed.
    check(wwaxis::install::registered_generation()==generation,"installation generation changed");
    // The dispatcher waits for InstalledLaunch (which owns app/job/temp) before
    // its own private environment workspace is collected. No reused temp.
    wwaxis::trust::Workspace tmp(L"installed-dispatch");
    auto env=wwaxis::trust::protected_child_environment(tmp.path());
    auto line=L"\""+target+L"\""+args;
    STARTUPINFOW si{};si.cb=sizeof(si);PROCESS_INFORMATION pi{};
    check(wwaxis::install::registered_generation()==generation,"installation generation changed");
    check(CreateProcessW(target.c_str(),line.data(),nullptr,nullptr,FALSE,CREATE_UNICODE_ENVIRONMENT,
        env.data(),generation.c_str(),&si,&pi)!=FALSE,"protected installed launcher failed");
    Handle child(pi.hProcess),thread(pi.hThread);
    if(WaitForSingleObject(child.h,INFINITE)!=WAIT_OBJECT_0){
        tmp.abandon();throw std::runtime_error("installed launcher exit unknown");
    }
    DWORD rc=1;check(GetExitCodeProcess(child.h,&rc)!=FALSE,"installed launcher exit code unknown");
    return rc;
}
}
int WINAPI wWinMain(HINSTANCE,HINSTANCE,LPWSTR,int){
    try{return static_cast<int>(dispatch());}
    catch(...){MessageBoxW(nullptr,L"无法确认受保护的安装版本或启动入口。未尝试不安全的备用方式。\nCould not confirm the protected installation or launch entry. No unsafe fallback was attempted.",L"WWAxis",MB_OK|MB_ICONERROR);return 1;}
}
