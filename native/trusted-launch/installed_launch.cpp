#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <cstdint>
#include <limits>
#include <string>
#include <stdexcept>
#include "secure_store.h"
#include "child_env.h"

namespace {
using wwaxis::trust::Workspace;
struct Handle {
    HANDLE h{};
    explicit Handle(HANDLE value=nullptr):h(value){}
    ~Handle(){if(h && h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
    Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;
};
void check(bool ok,const char* why){if(!ok)throw std::runtime_error(why);}
std::wstring launcher_path(){
    std::wstring p(32768,L'\0');
    const DWORD n=GetModuleFileNameW(nullptr,p.data(),static_cast<DWORD>(p.size()));
    check(n>0 && n<p.size(),"launcher path unavailable");p.resize(n);return p;
}
struct Options{HANDLE ack=nullptr;std::wstring args;};
Options parse_args(){
    int n=0;LPWSTR* a=CommandLineToArgvW(GetCommandLineW(),&n);
    check(a!=nullptr,"cannot parse arguments");
    Options out;
    try {
        for(int i=1;i<n;++i){
            const std::wstring v=a[i];
            if(n==2 && v.rfind(L"--ack=",0)==0){
                check(v.size()>6,"empty ack");
                std::uintptr_t handle=0;
                for(std::size_t k=6;k<v.size();++k){
                    check(v[k]>=L'0' && v[k]<=L'9',"invalid ack");
                    const auto digit=static_cast<unsigned>(v[k]-L'0');
                    check(handle<=(std::numeric_limits<std::uintptr_t>::max()-digit)/10,"ack overflow");
                    handle=handle*10+digit;
                }
                out.ack=reinterpret_cast<HANDLE>(handle);
                check(out.ack && GetFileType(out.ack)==FILE_TYPE_PIPE,"invalid inherited ack pipe");
            } else {
                check(v==L"--disable-gpu" || v==L"--ww-compat-gpu" ||
                      v==L"--disable-gpu-rasterization" || v==L"--ww-low-gpu-mem","unsupported launcher argument");
                out.args+=L" "+v;
            }
        }
    } catch (...) {LocalFree(a);throw;}
    LocalFree(a);return out;
}
void wait_job_empty(HANDLE job){
    for(;;){
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
        check(QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&info,sizeof(info),nullptr)!=FALSE,
              "application lifetime unknown");
        if(info.ActiveProcesses==0)return;
        Sleep(100);
    }
}
DWORD run(){
    check(SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)!=FALSE,"safe system DLL search unavailable");
    auto options=parse_args();Handle ack(options.ack);
    const auto self=launcher_path();
    const auto at=self.find_last_of(L'\\');
    check(at!=std::wstring::npos && _wcsicmp(self.substr(at+1).c_str(),L"InstalledLaunch.exe")==0,
        "unexpected launcher identity");
    const auto root=self.substr(0,at);
    auto dir=wwaxis::trust::pin_directory(root);
    auto self_guard=wwaxis::trust::pin_file(self);
    const auto image=root+L"\\WWAxis.exe";
    auto exe=wwaxis::trust::pin_internal_image(image);
    auto asar=wwaxis::trust::pin_file(root+L"\\resources\\app.asar");
    Workspace workspace(L"installed-runtime");
    auto env=wwaxis::trust::protected_child_environment(workspace.path());
    auto command=L"\""+image+L"\""+options.args;
    Handle job(CreateJobObjectW(nullptr,nullptr));
    check(job.h!=nullptr,"cannot create app lifetime job");
    // No breakaway, and no kill-on-close: a launcher failure must not kill
    // an already running editor and compromise its user data.
    STARTUPINFOW si{};si.cb=sizeof(si);PROCESS_INFORMATION pi{};
    check(CreateProcessW(image.c_str(),command.data(),nullptr,nullptr,FALSE,
      CREATE_SUSPENDED|CREATE_UNICODE_ENVIRONMENT,env.data(),root.c_str(),&si,&pi)!=FALSE,"cannot create application");
    Handle child(pi.hProcess),thread(pi.hThread);
    if(!AssignProcessToJobObject(job.h,child.h)){
        if(!TerminateProcess(child.h,1) || WaitForSingleObject(child.h,10000)!=WAIT_OBJECT_0)workspace.abandon();
        throw std::runtime_error("cannot contain new application");
    }
    if(ResumeThread(thread.h)==DWORD(-1)){
        if(!TerminateProcess(child.h,1) || WaitForSingleObject(child.h,10000)!=WAIT_OBJECT_0)workspace.abandon();
        throw std::runtime_error("cannot resume new application");
    }
    if(ack.h){
        // This ACK certifies only OS creation/containment/resume, never app ready.
        const unsigned char accepted=1;DWORD count=0;
        const bool delivered=WriteFile(ack.h,&accepted,1,&count,nullptr) && count==1;
        CloseHandle(ack.h);ack.h=nullptr;
        // ACK failure does not terminate a live app. Continue owning its private
        // workspace until the full contained process tree has naturally exited.
        (void)delivered;
    }
    try {
        check(WaitForSingleObject(child.h,INFINITE)==WAIT_OBJECT_0,"application exit unavailable");
        DWORD code=1;check(GetExitCodeProcess(child.h,&code)!=FALSE,"application exit code unavailable");
        wait_job_empty(job.h);
        return code;
    } catch(...) {workspace.abandon();throw;}
}
}
int WINAPI wWinMain(HINSTANCE,HINSTANCE,LPWSTR command,int){
    try{return static_cast<int>(run());}
    catch(...){
        // For setup handoff, close all inherited handles by exiting promptly.
        // Do not block the waiting installer on an error dialog.
        if(command && std::wstring(command).rfind(L"--ack=",0)==0)return 1;
        MessageBoxW(nullptr,L"无法建立受保护的 WWAxis 启动或确认退出。未使用不安全的备用方式。\nProtected WWAxis launch or exit could not be confirmed. No unsafe fallback was used.",L"WWAxis",MB_OK|MB_ICONERROR);return 1;}
}
