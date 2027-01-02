/*
 * WWAxis project-owned native installation generation staging.
 * New-generation installation. No legacy uninstaller or user-writable temporary
 * handoff is used; machine registration is transacted by install_registration.
 */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#define NOMINMAX
#include <windows.h>
#include <string>
#include <stdexcept>
#include <cstdint>
#include <cwchar>
#include <vector>
#include <tlhelp32.h>
#include <utility>
#include <atomic>
#include <thread>
#include <exception>
#include "install_registration.h"
#include "secure_store.h"
#include "payload.h"
#include "child_env.h"

namespace {
using wwaxis::trust::Guard;
constexpr wchar_t product[] = L"WWAxis";
constexpr wchar_t title[] = L"WWAxis 1.1.1";
constexpr wchar_t window_class[] = L"WWAxis.NativeInstall.Stage";
constexpr int path_edit_id=101, accept_id=102, cancel_id=103, browse_id=104, path_list_id=105;
constexpr UINT_PTR activity_timer=7;
HWND edit_path=nullptr, status_text=nullptr, accept_button=nullptr;
HINSTANCE instance=nullptr;
std::wstring selected_parent;
bool accepted=false;
bool launch_after=false;
bool desktop_shortcut=true;
int page=201;
std::atomic<std::uint32_t> done_files{0},total_files{0};
std::atomic<int> work_phase{0};
bool working=false;
unsigned activity_tick=0;
HWND path_list=nullptr,browse_button=nullptr,cancel_button=nullptr;
std::wstring browse_base;
HWND launch_box=nullptr,desktop_box=nullptr;
HWND frame=nullptr;

std::wstring join(const std::wstring& base,const wchar_t* leaf) {
    return base + L"\\" + leaf;
}
std::wstring fresh_leaf() {
    // System random API is dynamically loaded only from System32.
    using RandomFn = BOOLEAN (WINAPI*)(PVOID,ULONG);
    HMODULE advapi=LoadLibraryExW(L"advapi32.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!advapi) throw std::runtime_error("system RNG unavailable");
    auto random=reinterpret_cast<RandomFn>(GetProcAddress(advapi,"SystemFunction036"));
    unsigned char bytes[16]{};
    const bool ok=random && random(bytes,sizeof(bytes));
    FreeLibrary(advapi);
    if (!ok) throw std::runtime_error("system RNG failed");
    const wchar_t hex[]=L"0123456789abcdef";
    std::wstring name=L"WWAxis-1.1.1-";
    for (unsigned char b:bytes) { name+=hex[b>>4]; name+=hex[b&15]; }
    return name;
}
void progress(std::uint32_t done,std::uint32_t total) {
    total_files.store(total,std::memory_order_relaxed);
    done_files.store(done,std::memory_order_relaxed);
}
std::wstring phase_text() {
    switch(work_phase.load()) {
    case 1: return L"正在建立保护目录 / Establishing protected destination";
    case 2: return L"正在验证并写入文件 / Verifying and preparing files: "+
        std::to_wstring(done_files.load())+L" / "+std::to_wstring(total_files.load());
    case 3: return L"等待旧程序自然退出 / Waiting for the previous application to exit";
    case 4: return L"登记安装与快捷方式 / Registering protected installation";
    case 5: return L"等待受保护启动确认 / Waiting for protected launch acceptance";
    default:return L"准备安装 / Preparing installation";
    }
}
void browse_protected() {
    wchar_t input[MAX_PATH]{};
    if(!GetWindowTextW(edit_path,input,MAX_PATH))return;
    std::wstring parent=input;
    // No shell picker/extension or untrusted path enumeration in the elevated
    // GUI. The only browse roots are objects proven protected by CORE.
    if(_wcsicmp(parent.c_str(),join(wwaxis::trust::program_files(),product).c_str())==0 &&
        GetFileAttributesW(parent.c_str())==INVALID_FILE_ATTRIBUTES) {
        if(GetLastError()!=ERROR_FILE_NOT_FOUND)throw std::runtime_error("default directory cannot be inspected");
        parent=wwaxis::trust::program_files();
    }
    auto guard=wwaxis::trust::pin_directory(parent);
    SendMessageW(path_list,LB_RESETCONTENT,0,0);
    browse_base=parent;
    WIN32_FIND_DATAW data{};
    HANDLE search=FindFirstFileW(join(parent,L"*").c_str(),&data);
    if(search==INVALID_HANDLE_VALUE) {
        if(GetLastError()==ERROR_FILE_NOT_FOUND)return;
        throw std::runtime_error("cannot enumerate protected folder");
    }
    try {
        do {
            if((data.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)==0 ||
               (data.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0 ||
               wcscmp(data.cFileName,L".")==0 || wcscmp(data.cFileName,L"..")==0)continue;
            try {
                auto child=wwaxis::trust::pin_directory(join(parent,data.cFileName));
                if(SendMessageW(path_list,LB_ADDSTRING,0,reinterpret_cast<LPARAM>(data.cFileName))<0)
                    throw std::runtime_error("cannot display folder");
            }catch(const std::exception&){/* inaccessible folders are not offered */}
        } while(FindNextFileW(search,&data));
        if(GetLastError()!=ERROR_NO_MORE_FILES)throw std::runtime_error("folder enumeration incomplete");
        FindClose(search);
    }catch(...){FindClose(search);throw;}
    SetWindowTextW(status_text,L"仅列出已通过静态保护检查的子目录；双击进入 / Only protected children are listed; double-click to enter");
}
LRESULT CALLBACK window_proc(HWND wnd,UINT msg,WPARAM wp,LPARAM lp) {
    switch(msg) {
    case WM_PAINT: {
        PAINTSTRUCT ps{};HDC dc=BeginPaint(wnd,&ps);RECT client{};GetClientRect(wnd,&client);
        HBITMAP bmp=LoadBitmapW(instance,MAKEINTRESOURCEW(page));
        if(bmp) {
            BITMAP b{};GetObjectW(bmp,sizeof(b),&b);HDC src=CreateCompatibleDC(dc);
            if(src) { auto old=SelectObject(src,bmp);StretchBlt(dc,0,0,client.right,client.bottom,src,0,0,b.bmWidth,b.bmHeight,SRCCOPY);SelectObject(src,old);DeleteDC(src); }
            DeleteObject(bmp);
        }
        if(page==202) {
            const auto completed=done_files.load(),total=total_files.load();
            // Forty-segment ongoing ACTIVITY animation, not a false percent.
            // The actual written-file count is displayed separately.
            const int width=client.right-40;
            if(width>80) {
                HBRUSH inactive=CreateSolidBrush(RGB(45,55,65)),active=CreateSolidBrush(RGB(0,190,205));
                for(unsigned i=0;i<40;i++) {
                    RECT segment{20+static_cast<LONG>(i*width/40),260,
                        20+static_cast<LONG>((i+1)*width/40)-2,280};
                    const unsigned distance=(i+40-activity_tick)%40;
                    FillRect(dc,&segment,distance<5?active:inactive);
                }
                DeleteObject(active);DeleteObject(inactive);
            }
            (void)completed;(void)total;
        }
        EndPaint(wnd,&ps);return 0;
    }
    case WM_CREATE: {
        CreateWindowW(L"STATIC",L"Choose an existing protected program directory:",WS_CHILD|WS_VISIBLE,
            16,15,540,25,wnd,nullptr,instance,nullptr);
        edit_path=CreateWindowExW(WS_EX_CLIENTEDGE,L"EDIT",selected_parent.c_str(),
            WS_CHILD|WS_VISIBLE|WS_TABSTOP|ES_AUTOHSCROLL,16,44,540,25,wnd,
            reinterpret_cast<HMENU>(static_cast<INT_PTR>(path_edit_id)),instance,nullptr);
        SendMessageW(edit_path,EM_LIMITTEXT,MAX_PATH-1,0);
        browse_button=CreateWindowW(L"BUTTON",L"浏览 / Browse",WS_CHILD|WS_VISIBLE|WS_TABSTOP,
            570,44,140,25,wnd,reinterpret_cast<HMENU>(static_cast<INT_PTR>(browse_id)),instance,nullptr);
        path_list=CreateWindowExW(WS_EX_CLIENTEDGE,L"LISTBOX",L"",WS_CHILD|WS_VISIBLE|WS_TABSTOP|WS_VSCROLL|LBS_NOTIFY,
            570,84,375,150,wnd,reinterpret_cast<HMENU>(static_cast<INT_PTR>(path_list_id)),instance,nullptr);
        status_text=CreateWindowW(L"STATIC",L"选择受保护的程序目录，将建立新独立安装代次。旧资料不迁移。",
            WS_CHILD|WS_VISIBLE,16,84,540,46,wnd,nullptr,instance,nullptr);
        accept_button=CreateWindowW(L"BUTTON",L"安装 / Install",WS_CHILD|WS_VISIBLE|WS_TABSTOP|BS_DEFPUSHBUTTON,
            16,140,265,30,wnd,reinterpret_cast<HMENU>(static_cast<INT_PTR>(accept_id)),instance,nullptr);
        cancel_button=CreateWindowW(L"BUTTON",L"Cancel / 取消",WS_CHILD|WS_VISIBLE|WS_TABSTOP,
            296,140,105,30,wnd,reinterpret_cast<HMENU>(static_cast<INT_PTR>(cancel_id)),instance,nullptr);
        launch_box=CreateWindowW(L"BUTTON",L"完成后启动 / Launch when finished",WS_CHILD|WS_VISIBLE|WS_TABSTOP|BS_AUTOCHECKBOX,
            16,185,335,28,wnd,nullptr,instance,nullptr);
        if(launch_box) SendMessageW(launch_box,BM_SETCHECK,BST_CHECKED,0);
        desktop_box=CreateWindowW(L"BUTTON",L"创建桌面快捷方式（保留已有） / Create desktop shortcut (keep existing)",WS_CHILD|WS_VISIBLE|WS_TABSTOP|BS_AUTOCHECKBOX,16,220,630,28,wnd,nullptr,instance,nullptr);
        if(desktop_box)SendMessageW(desktop_box,BM_SETCHECK,desktop_shortcut?BST_CHECKED:BST_UNCHECKED,0);
        return 0;
    }
    case WM_TIMER:
        if(working && wp==activity_timer) {
            activity_tick=(activity_tick+1)%40;
            SetWindowTextW(status_text,phase_text().c_str());
            InvalidateRect(wnd,nullptr,FALSE);
        }
        return 0;
    case WM_COMMAND:
        if(working)return 0;
        if(LOWORD(wp)==browse_id && HIWORD(wp)==BN_CLICKED) {
            try { browse_protected(); }
            catch(...) { SendMessageW(path_list,LB_RESETCONTENT,0,0);browse_base.clear();
                SetWindowTextW(status_text,L"无法确认此目录的保护条件 / Folder protection could not be confirmed"); }
            return 0;
        }
        if(LOWORD(wp)==path_list_id && HIWORD(wp)==LBN_DBLCLK) {
            try {
                auto selected=SendMessageW(path_list,LB_GETCURSEL,0,0);
                if(selected==LB_ERR || browse_base.empty())return 0;
                auto len=SendMessageW(path_list,LB_GETTEXTLEN,selected,0);
                if(len<=0 || len>=MAX_PATH)return 0;
                wchar_t leaf[MAX_PATH]{};
                if(SendMessageW(path_list,LB_GETTEXT,selected,reinterpret_cast<LPARAM>(leaf))==LB_ERR)return 0;
                auto path=join(browse_base,leaf);auto guard=wwaxis::trust::pin_directory(path);
                SetWindowTextW(edit_path,path.c_str());browse_protected();
            }catch(...){SetWindowTextW(status_text,L"目录已变化或无法验证 / Folder changed or cannot be verified");}
            return 0;
        }
        if(LOWORD(wp)==accept_id && HIWORD(wp)==BN_CLICKED) {
            wchar_t input[MAX_PATH]{};
            if(!GetWindowTextW(edit_path,input,MAX_PATH)) return 0;
            selected_parent=input;
            launch_after=launch_box && SendMessageW(launch_box,BM_GETCHECK,0,0)==BST_CHECKED;
            desktop_shortcut=desktop_box && SendMessageW(desktop_box,BM_GETCHECK,0,0)==BST_CHECKED;
            accepted=true;
            // Stop taking setup input before any write. Keep this window
            // responsive on its own message loop, not on the installation worker.
            working=true;page=202;
            for(HWND control:{edit_path,accept_button,cancel_button,launch_box,desktop_box,browse_button,path_list})
                if(control)ShowWindow(control,SW_HIDE);
            SetWindowTextW(status_text,L"安装进行中；完成后再关闭 / Installation in progress; wait before closing");
            PostQuitMessage(0);
            return 0;
        }
        if(LOWORD(wp)==cancel_id) DestroyWindow(wnd);
        return 0;
    case WM_CLOSE: if(!working)DestroyWindow(wnd);return 0;
    case WM_DESTROY: PostQuitMessage(0);return 0;
    default: return DefWindowProcW(wnd,msg,wp,lp);
    }
}
HWND select_parent() {
    WNDCLASSW cls{};
    cls.lpfnWndProc=window_proc;cls.hInstance=instance;cls.lpszClassName=window_class;
    cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    cls.hbrBackground=reinterpret_cast<HBRUSH>(COLOR_WINDOW+1);
    if(!RegisterClassW(&cls)) throw std::runtime_error("window registration failed");
    HWND wnd=CreateWindowExW(0,window_class,title,WS_OVERLAPPED|WS_CAPTION|WS_SYSMENU|WS_VISIBLE,
        CW_USEDEFAULT,CW_USEDEFAULT,1024,576,nullptr,nullptr,instance,nullptr);
    frame=wnd;
    if(!wnd || !edit_path || !status_text || !accept_button || !launch_box || !desktop_box || !browse_button || !path_list || !cancel_button) throw std::runtime_error("window creation failed");
    MSG msg{};
    while (true) {
        const BOOL result=GetMessageW(&msg,nullptr,0,0);
        if(result<0) throw std::runtime_error("UI message failed");
        if(result==0) break;
        TranslateMessage(&msg);DispatchMessageW(&msg);
    }
    return wnd;
}
struct Generation {
    std::wstring root;
    Guard root_guard;
    Guard image_guard;
    Guard asar_guard;
};
Generation prepare_generation(HMODULE image,const std::wstring& parent) {
    auto parent_guard=wwaxis::trust::pin_directory(parent);
    const auto leaf=fresh_leaf();
    const auto root=join(parent,leaf.c_str());
    auto root_guard=wwaxis::trust::create_directory_new(root);
    work_phase.store(2);
    auto names=wwaxis::trust::extract_payload(image,root,progress);
    wwaxis::install::install_uninstaller(image,root);
    wwaxis::install::install_launcher(image,root);
    names.push_back(L"InstalledLaunch.exe");
    wwaxis::install::seal_installed_files(root,names);
    auto exe=wwaxis::trust::pin_internal_image(join(root,L"WWAxis.exe"));
    auto asar=wwaxis::trust::pin_file(join(root,L"resources\\app.asar"));
    return {root,std::move(root_guard),std::move(exe),std::move(asar)};
}
struct Handle {
    HANDLE h=nullptr;
    explicit Handle(HANDLE value=nullptr):h(value){}
    ~Handle(){if(h && h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
};
void wait_previous_exit(const std::wstring& previous) {
    if(previous.empty()) return;
    auto root=wwaxis::trust::pin_directory(previous);
    const auto path=join(previous,L"WWAxis.exe");
    auto guard=wwaxis::trust::pin_file(path);
    // Enumerate and wait only exact protected previous program image. Never
    // terminate a process. Inability to query a same-name process fails closed.
    const ULONGLONG deadline=GetTickCount64()+120000;
    while(true) {
        Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));
        if(snapshot.h==INVALID_HANDLE_VALUE)throw std::runtime_error("process snapshot failed");
        PROCESSENTRY32W item{};item.dwSize=sizeof(item);
        if(!Process32FirstW(snapshot.h,&item))throw std::runtime_error("process enumeration failed");
        bool found=false;
        do {
            if(_wcsicmp(item.szExeFile,L"WWAxis.exe")!=0)continue;
            Handle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,item.th32ProcessID));
            if(!proc.h) {
                if(GetLastError()==ERROR_INVALID_PARAMETER)continue; // exited during enumeration
                throw std::runtime_error("cannot inspect existing application");
            }
            wchar_t imagePath[32768]{};DWORD count=32768;
            if(!QueryFullProcessImageNameW(proc.h,0,imagePath,&count))throw std::runtime_error("cannot identify existing application");
            if(_wcsicmp(imagePath,path.c_str())!=0)continue;
            found=true;
            const ULONGLONG now=GetTickCount64();if(now>=deadline)throw std::runtime_error("application did not exit");
            if(WaitForSingleObject(proc.h,static_cast<DWORD>(deadline-now))!=WAIT_OBJECT_0)
                throw std::runtime_error("application did not exit");
        } while(Process32NextW(snapshot.h,&item));
        if(GetLastError()!=ERROR_NO_MORE_FILES)throw std::runtime_error("incomplete process enumeration");
        if(!found)return;
    }
}
void launch_verified(const Generation& generation) {
    const auto path=join(generation.root,L"InstalledLaunch.exe");
    auto guard=wwaxis::trust::pin_file(path);
    // Native launcher owns the actual application temporary directory/job.
    // Keep this separate handshake workspace protected until the launcher ACK.
    wwaxis::trust::Workspace handoff(L"installed-handoff");
    auto env=wwaxis::trust::protected_child_environment(handoff.path());
    SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE};
    HANDLE read_raw=nullptr,write_raw=nullptr;
    if(!CreatePipe(&read_raw,&write_raw,&sa,0))throw std::runtime_error("cannot create launch ACK pipe");
    Handle read(read_raw),write(write_raw);
    if(!SetHandleInformation(read.h,HANDLE_FLAG_INHERIT,0))throw std::runtime_error("cannot isolate ACK");
    SIZE_T bytes=0;InitializeProcThreadAttributeList(nullptr,1,0,&bytes);
    if(!bytes)throw std::runtime_error("cannot initialize handle allowlist");
    std::vector<unsigned char> storage(bytes);
    auto* list=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if(!InitializeProcThreadAttributeList(list,1,0,&bytes))throw std::runtime_error("cannot initialize handle allowlist");
    struct Cleanup{LPPROC_THREAD_ATTRIBUTE_LIST p;~Cleanup(){DeleteProcThreadAttributeList(p);}} cleanup{list};
    if(!UpdateProcThreadAttribute(list,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,&write.h,sizeof(write.h),nullptr,nullptr))
        throw std::runtime_error("cannot constrain inherited handles");
    std::wstring line=L"\""+path+L"\" --ack="+std::to_wstring(reinterpret_cast<std::uintptr_t>(write.h));
    STARTUPINFOEXW si{};si.StartupInfo.cb=sizeof(si);si.lpAttributeList=list;PROCESS_INFORMATION pi{};
    if(!CreateProcessW(path.c_str(),line.data(),nullptr,nullptr,TRUE,
        CREATE_UNICODE_ENVIRONMENT|EXTENDED_STARTUPINFO_PRESENT,env.data(),generation.root.c_str(),&si.StartupInfo,&pi))
        throw std::runtime_error("protected launcher failed");
    Handle process(pi.hProcess),thread(pi.hThread);
    CloseHandle(write.h);write.h=nullptr;
    unsigned char result=0;DWORD received=0;
    // Wait for the sole writer to report actual child OS acceptance or close.
    // A failed read is not interpreted as successful installation.
    if(!ReadFile(read.h,&result,1,&received,nullptr) || received!=1 || result!=1) {
        handoff.abandon();
        throw std::runtime_error("application launch acceptance unavailable");
    }
}
std::wstring default_program_root() {
    auto dir=join(wwaxis::trust::program_files(),product);
    DWORD attr=GetFileAttributesW(dir.c_str());
    if(attr==INVALID_FILE_ATTRIBUTES) {
        if(GetLastError()!=ERROR_FILE_NOT_FOUND)throw std::runtime_error("program root unavailable");
        auto created=wwaxis::trust::create_directory_new(dir);
    } else {
        auto pinned=wwaxis::trust::pin_directory(dir);
    }
    return dir;
}
std::wstring parent_of_generation(const std::wstring& generation) {
    const auto at=generation.find_last_of(L'\\');
    if(at==std::wstring::npos || at<=2)throw std::runtime_error("invalid installed generation");
    return generation.substr(0,at);
}
}

std::wstring perform_install(HINSTANCE h,wwaxis::install::Registration& registration,
    const std::wstring& previous,const std::wstring& parent,bool silent,bool launch,bool desktop) {
    work_phase.store(1);
    const auto stable_root=default_program_root();
    auto stable_guard=wwaxis::trust::pin_directory(stable_root);
    const auto destination=_wcsicmp(parent.c_str(),stable_root.c_str())==0?stable_root:parent;
    auto generation=prepare_generation(h,destination);
    work_phase.store(3);wait_previous_exit(previous);
    work_phase.store(4);wwaxis::install::install_machine_entry(h);
    registration.publish(generation.root,!silent && desktop,silent);
    if(silent || launch) {
        work_phase.store(5);
        try { launch_verified(generation); }
        catch (...) { registration.rollback(); throw; }
    }
    registration.confirm();
    return generation.root;
}
void await_worker(HWND wnd,std::thread& worker,HANDLE done) {
    const bool timer=SetTimer(wnd,activity_timer,70,nullptr)!=0;
    // Only this UI thread dispatches messages. While working its command/close
    // handlers refuse mutation/cancellation. Worker never calls HWND functions.
    for(;;) {
        DWORD wait=MsgWaitForMultipleObjects(1,&done,FALSE,timer?INFINITE:70,QS_ALLINPUT);
        if(wait==WAIT_OBJECT_0)break;
        if(wait==WAIT_OBJECT_0+1) {
            MSG msg{};for(unsigned count=0;count<64 && PeekMessageW(&msg,nullptr,0,0,PM_REMOVE);++count){
                if(msg.message==WM_QUIT)continue;
                TranslateMessage(&msg);DispatchMessageW(&msg);
            }
        } else if(wait==WAIT_TIMEOUT && !timer){
            SendMessageW(wnd,WM_TIMER,activity_timer,0);
        } else { // A failed UI wait is not permission to terminate the installer.
            WaitForSingleObject(done,INFINITE);break;
        }
    }
    if(timer)KillTimer(wnd,activity_timer);worker.join();working=false;
}
int WINAPI wWinMain(HINSTANCE h,HINSTANCE,LPWSTR command,int) {
    instance=h;
    if(!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32))return 1;
    bool silent=false;
    if(command && *command){
        if(std::wcscmp(command,L"/S /force-run")!=0)return ERROR_INVALID_PARAMETER;
        silent=true;
    }
    HWND wnd=nullptr;
    const wchar_t* operation=L"检查安装登记 / Checking installation registration";
    try {
        wwaxis::install::Registration registration;
        const auto previous=registration.previous_generation();
        operation=previous.empty()?L"首次安装 / New installation":L"更新安装 / Updating installation";
        if(silent && previous.empty())throw std::runtime_error("no trusted previous installation");
        selected_parent=previous.empty()?join(wwaxis::trust::program_files(),product):parent_of_generation(previous);
        desktop_shortcut=previous.empty();
        if(silent){(void)perform_install(h,registration,previous,selected_parent,true,true,false);return 0;}
        wnd=select_parent();
        if(!accepted)return ERROR_CANCELLED;
        // Values become immutable at acceptance. Registration is accessed only
        // by worker until join; no UI command may re-enter the transaction.
        const auto parent=selected_parent;const bool launch=launch_after,desktop=desktop_shortcut;
        Handle ready(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        if(!ready.h)throw std::runtime_error("cannot initialize progress event");
        std::exception_ptr failure;std::wstring installed;
        std::thread worker([&]{
            try { installed=perform_install(h,registration,previous,parent,false,launch,desktop); }
            catch(...) { failure=std::current_exception(); }
            SetEvent(ready.h);
        });
        await_worker(wnd,worker,ready.h);
        if(failure)std::rethrow_exception(failure);
        page=203;InvalidateRect(wnd,nullptr,FALSE);UpdateWindow(wnd);
        const auto note=L"安装目录 / Installation directory:\n"+installed+L"\nInstalledLaunch.exe";
        MessageBoxW(wnd,note.c_str(),title,MB_ICONINFORMATION|MB_OK);DestroyWindow(wnd);
        return 0;
    } catch(const std::exception& e) {
        if(!silent){
            std::wstring message=std::wstring(operation)+L"\n安装未完成，请保留以下错误详情。若涉及注册表，请勿自行修改系统权限。\nInstallation failed. Please keep the details below.\n";
            const char* reason=e.what();
            if(reason){const int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,reason,-1,nullptr,0);
                if(n>1 && n<1024){std::wstring detail(static_cast<std::size_t>(n),L'\0');
                    if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,reason,-1,detail.data(),n)>0){detail.resize(n-1);message+=detail;}}}
            MessageBoxW(wnd,message.c_str(),title,MB_ICONERROR|MB_OK);
            if(wnd)DestroyWindow(wnd);
        }
        return 1;
    } catch(...) {
        if(!silent)MessageBoxW(nullptr,L"Unexpected installation failure / 安装遇到未知错误",title,MB_OK|MB_ICONERROR);
        return 1;
    }
}
