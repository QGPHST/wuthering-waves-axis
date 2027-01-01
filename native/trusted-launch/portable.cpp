#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <algorithm>
#include <stdexcept>
#include <string>
#include <iterator>
#include <vector>
#include "payload.h"
#include "child_env.h"
#include "secure_store.h"

namespace {
using wwaxis::trust::Workspace;
struct Handle {
    HANDLE h{};
    explicit Handle(HANDLE value=nullptr):h(value){}
    ~Handle() { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); }
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
};
void check(bool ok, const char* why) { if (!ok) throw std::runtime_error(why); }
std::wstring module_path() {
    std::wstring p(32768,L'\0');
    const DWORD n=GetModuleFileNameW(nullptr,p.data(),DWORD(p.size()));
    check(n>0 && n<p.size(),"cannot identify launcher");
    p.resize(n); return p;
}
std::wstring gpu_arguments() {
    int argc=0;
    LPWSTR* argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    check(argv!=nullptr,"cannot parse arguments");
    std::wstring args;
    try {
        // Only the application-documented graphics settings are accepted.
        for(int i=1;i<argc;i++) {
            std::wstring a(argv[i]);
            check(a==L"--disable-gpu" || a==L"--ww-compat-gpu" ||
                  a==L"--disable-gpu-rasterization" || a==L"--ww-low-gpu-mem",
                  "unsupported portable argument");
            args += L" " + a;
        }
    } catch (...) { LocalFree(argv); throw; }
    LocalFree(argv); return args;
}
bool wait_empty(HANDLE job,DWORD timeout) {
    const ULONGLONG start=GetTickCount64();
    for (;;) {
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
        if (!QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&info,sizeof(info),nullptr)) return false;
        if (!info.ActiveProcesses) return true;
        if (GetTickCount64()-start>=timeout) return false;
        Sleep(100);
    }
}
DWORD run_portable() {
    check(SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)!=FALSE,
          "cannot establish safe DLL search");
    const auto args=gpu_arguments();
    Workspace workspace(L"portable");
    const auto app=workspace.path()+L"\\app";
    const auto temp=workspace.path()+L"\\temp";
    wwaxis::trust::create_directory_new(app);
    wwaxis::trust::create_directory_new(temp);
    wwaxis::trust::extract_payload(GetModuleHandleW(nullptr),app);
    const auto image=app+L"\\WWAxis.exe";
    auto dirGuard=wwaxis::trust::pin_directory(app);
    auto imageGuard=wwaxis::trust::pin_internal_image(image);
    auto env=wwaxis::trust::protected_child_environment(temp,module_path());
    auto cmd=L"\""+image+L"\""+args;
    Handle job(CreateJobObjectW(nullptr,nullptr));
    check(job.h!=nullptr,"cannot create portable job");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit{};
    // No breakaway; only processes created as part of this instance join this job.
    limit.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    check(SetInformationJobObject(job.h,JobObjectExtendedLimitInformation,&limit,sizeof(limit))!=FALSE,
          "cannot configure portable job");
    STARTUPINFOW si{}; si.cb=sizeof(si);
    PROCESS_INFORMATION pi{};
    check(CreateProcessW(image.c_str(),cmd.data(),nullptr,nullptr,FALSE,
         CREATE_SUSPENDED|CREATE_UNICODE_ENVIRONMENT,env.data(),app.c_str(),&si,&pi)!=FALSE,
         "cannot create protected application");
    Handle process(pi.hProcess), thread(pi.hThread);
    if (!AssignProcessToJobObject(job.h,process.h)) {
        if (!TerminateProcess(process.h,1) || WaitForSingleObject(process.h,10000)!=WAIT_OBJECT_0) workspace.abandon();
        throw std::runtime_error("cannot contain portable process");
    }
    if (ResumeThread(thread.h)==DWORD(-1)) {
        TerminateJobObject(job.h,1);
        if (!wait_empty(job.h,10000)) workspace.abandon();
        throw std::runtime_error("cannot start protected application");
    }
    if (WaitForSingleObject(process.h,INFINITE)!=WAIT_OBJECT_0) {
        TerminateJobObject(job.h,1);
        if (!wait_empty(job.h,10000)) workspace.abandon();
        throw std::runtime_error("portable exit status unknown");
    }
    DWORD rc=1;
    if (!GetExitCodeProcess(process.h,&rc)) {
        TerminateJobObject(job.h,1);
        if (!wait_empty(job.h,10000)) workspace.abandon();
        throw std::runtime_error("portable exit code unknown");
    }
    // Allow normal Chromium descendant shutdown. If workers are still active,
    // terminate only this job. No breakaway is permitted. If the job cannot be
    // proved empty, preserve the protected, never-reused workspace.
    if (!wait_empty(job.h,10000)) {
        if (!TerminateJobObject(job.h,rc) || !wait_empty(job.h,10000)) {
            workspace.abandon();
            throw std::runtime_error("portable child cleanup could not be confirmed");
        }
    }
    return rc;
}
}
int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int) {
    try { return static_cast<int>(run_portable()); }
    catch (...) {
        MessageBoxW(nullptr,
            L"WWAxis could not establish or finish the protected portable session. No unsafe fallback was started. Please use the official download and try again.\n"
            L"WWAxis 无法建立或完成受保护的便携会话，未使用不安全的备用启动方式。",
            L"WWAxis",MB_OK|MB_ICONERROR|MB_SETFOREGROUND);
        return 1;
    }
}
