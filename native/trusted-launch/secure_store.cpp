#include "secure_store.h"
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <algorithm>
#include <utility>
#if !defined(_M_X64) && !defined(__x86_64__)
#error WWAxis trusted launch requires a native x64 target
#endif
#include <array>
#include <cwchar>
#include <limits>
#include <mutex>
#include <stdexcept>
#include <vector>
#pragma comment(lib,"advapi32.lib")
#pragma comment(lib,"shell32.lib")
#pragma comment(lib,"ole32.lib")
#pragma comment(lib,"uuid.lib")
namespace wwaxis::trust {
namespace {
using Str=std::wstring;
[[noreturn]] void fail(const char* s) { throw std::runtime_error(s); }
struct Handle {
    HANDLE h=INVALID_HANDLE_VALUE;
    explicit Handle(HANDLE x):h(x){if(h==INVALID_HANDLE_VALUE)fail("open failed");}
    ~Handle(){if(h!=INVALID_HANDLE_VALUE) CloseHandle(h);}
    Handle(Handle&& x) noexcept:h(x.h){x.h=INVALID_HANDLE_VALUE;}
    Handle(const Handle&)=delete;
};
struct Local { void* p=nullptr; ~Local(){if(p)LocalFree(p);} };
bool eq(const Str&a,const Str&b) {return CompareStringOrdinal(a.c_str(),-1,b.c_str(),-1,TRUE)==CSTR_EQUAL;}
Str join(const Str&a,const Str&b){return a+(a.back()==L'\\'?L"":L"\\")+b;}
bool beneath(const Str& p,const Str& root){return p.size()>root.size()&&p[root.size()]==L'\\'&&eq(p.substr(0,root.size()),root);}
void component(const Str& x) {
    if(x.empty()||x.size()>255||x.back()==L'.'||x.back()==L' '||x.find_first_of(L"<>:\"/\\|?*")!=Str::npos)fail("invalid component");
    for(auto c:x)if(c<32)fail("control character");
    Str stem=x.substr(0,x.find(L'.'));
    while(!stem.empty() && stem.back()==L' ')stem.pop_back();
    for(auto n:{L"CON",L"AUX",L"PRN",L"NUL",L"CLOCK$",L"CONIN$",L"CONOUT$"})if(eq(stem,n))fail("device component");
    if(stem.size()==4&&(eq(stem.substr(0,3),L"COM")||eq(stem.substr(0,3),L"LPT"))&&(wcschr(L"0123456789\u00b9\u00b2\u00b3",stem[3])))fail("device component");
}
std::vector<Str> chain(const Str&p) {
    if(p.size()<3||p.size()>32700||!((p[0]>=L'A'&&p[0]<=L'Z')||(p[0]>=L'a'&&p[0]<=L'z'))||p[1]!=L':'||p[2]!=L'\\'||p.find(L'\0')!=Str::npos)fail("not an absolute DOS path");
    std::vector<Str> v{p.substr(0,3)};
    for(size_t i=3;i<p.size();) {
        auto j=p.find(L'\\',i);auto name=p.substr(i,j==Str::npos?j:j-i);component(name);
        v.push_back(join(v.back(),name));if(j==Str::npos)break;i=j+1;if(i==p.size())fail("trailing slash");
    }return v;
}
Str known_folder(REFKNOWNFOLDERID folder){
    static_assert(sizeof(void*)==8,"native x64 required");
    PWSTR p=nullptr;auto hr=SHGetKnownFolderPath(folder,KF_FLAG_DEFAULT,nullptr,&p);
    struct Free{PWSTR s;~Free(){CoTaskMemFree(s);}} free{p};
    if(FAILED(hr)||!p)fail("Program Files unavailable");Str s(p);if(chain(s).size()<2)fail("unsupported Program Files");return s;
}
Str known(){return known_folder(FOLDERID_ProgramFilesX64);}
Str ext(const Str&p){return L"\\\\?\\"+p;}
Str parent_of(const Str&p){auto v=chain(p);if(v.size()<2)fail("no parent");return v[v.size()-2];}
BY_HANDLE_FILE_INFORMATION info(HANDLE h){BY_HANDLE_FILE_INFORMATION i{};if(!GetFileInformationByHandle(h,&i))fail("object identity unavailable");return i;}
// Inspect the descriptor on the opened object, never a second path lookup. A deny
// is not used to cancel a dangerous allow: unsupported arrangements fail closed.
void acl(HANDLE h,bool dir,bool strict,bool internalImage=false) {
    PSID owner=nullptr;PACL d=nullptr;PSECURITY_DESCRIPTOR sd=nullptr;
    DWORD r=GetSecurityInfo(h,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&d,nullptr,&sd);Local sdMem{sd};
    if(r!=ERROR_SUCCESS||!sd||!owner||!IsValidSid(owner)||!d||!IsValidAcl(d))fail("missing owner or DACL");
    BOOL present=FALSE,def=FALSE;PACL actual=nullptr;if(!GetSecurityDescriptorDacl(sd,&present,&actual,&def)||!present||actual!=d)fail("ambiguous DACL");
    Local ti;if(!ConvertStringSidToSidW(L"S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464",&ti.p))fail("trusted SID unavailable");
    auto trusted=[&](PSID sid){return IsWellKnownSid(sid,WinLocalSystemSid)||IsWellKnownSid(sid,WinBuiltinAdministratorsSid)||EqualSid(sid,ti.p);};
    if(!trusted(owner))fail("untrusted owner");
    unsigned imageTrustees=0;
    if(internalImage) {
        if(!IsWellKnownSid(owner,WinBuiltinAdministratorsSid) || d->AceCount!=2)
            fail("unexpected internal image owner or trustee count");
        SECURITY_DESCRIPTOR_CONTROL control{}; DWORD revision{};
        if(!GetSecurityDescriptorControl(sd,&control,&revision) || !(control & SE_DACL_PROTECTED))
            fail("internal image must have a protected DACL");
    }
    const DWORD harmless=FILE_READ_DATA|FILE_READ_EA|FILE_READ_ATTRIBUTES|FILE_EXECUTE|READ_CONTROL|SYNCHRONIZE|GENERIC_READ|GENERIC_EXECUTE|((dir&&!strict)?(FILE_ADD_FILE|FILE_ADD_SUBDIRECTORY):0);
    for(DWORD i=0;i<d->AceCount;++i){
        void* q=nullptr;if(!GetAce(d,i,&q))fail("invalid ACE");
        auto ah=static_cast<ACE_HEADER*>(q);
        if(ah->AceType!=ACCESS_ALLOWED_ACE_TYPE&&ah->AceType!=ACCESS_DENIED_ACE_TYPE)fail("unsupported ACE");
        if(ah->AceFlags&~(OBJECT_INHERIT_ACE|CONTAINER_INHERIT_ACE|NO_PROPAGATE_INHERIT_ACE|INHERIT_ONLY_ACE|INHERITED_ACE))fail("unsupported ACE flags");
        auto ac=static_cast<ACCESS_ALLOWED_ACE*>(q);
        if(ah->AceSize<offsetof(ACCESS_ALLOWED_ACE,SidStart)+8)fail("truncated ACE");
        PSID sid=&ac->SidStart;
        auto hdr=static_cast<SID*>(sid);
        if(GetSidLengthRequired(hdr->SubAuthorityCount)>ah->AceSize-offsetof(ACCESS_ALLOWED_ACE,SidStart)||!IsValidSid(sid))fail("invalid ACE SID");
        if(internalImage) {
            // Exact descriptor created by Security(false,true), independent of ACE ordering.
            if(ah->AceType!=ACCESS_ALLOWED_ACE_TYPE || ah->AceFlags || ac->Mask!=FILE_ALL_ACCESS)
                fail("unexpected internal image permissions");
            if(IsWellKnownSid(sid,WinLocalSystemSid)) imageTrustees|=1;
            else if(IsWellKnownSid(sid,WinBuiltinAdministratorsSid)) imageTrustees|=2;
            else fail("unexpected internal image trustee");
        } else if(ah->AceType==ACCESS_ALLOWED_ACE_TYPE && !(ah->AceFlags&INHERIT_ONLY_ACE) &&
                  !trusted(sid) && (ac->Mask&~harmless)) fail("untrusted mutation rights");
    }
    if(internalImage && imageTrustees!=3) fail("incomplete internal image DACL");
}
void check(HANDLE h,const Str& path,bool dir,bool strict) {
    auto i=info(h);
    if(dir){FILE_CASE_SENSITIVE_INFO ci{};if(!GetFileInformationByHandleEx(h,FileCaseSensitiveInfo,&ci,sizeof(ci))||ci.Flags)fail("unsupported directory case mode");}
    if(!!(i.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=dir || (i.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DEVICE|FILE_ATTRIBUTE_OFFLINE))||(!dir&&i.nNumberOfLinks!=1))fail("unsupported object");
    auto n=GetFinalPathNameByHandleW(h,nullptr,0,FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
    if(!n||n>32767)fail("canonical path unavailable");std::vector<wchar_t> b(n+1);
    auto count=GetFinalPathNameByHandleW(h,b.data(),static_cast<DWORD>(b.size()),FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
    if(!count||count>=b.size()||!eq(Str(b.data(),count),ext(path)))fail("canonical identity mismatch");
    acl(h,dir,strict);
}
struct Security {
    Local sd;SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES),nullptr,FALSE};
    explicit Security(bool dir,bool internalImage=false) {
        auto s=dir?L"O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;GRGX;;;BU)":L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;BU)";
        // Apply at CREATE_NEW. Public entry points and sandbox resources retain RX.
        if(internalImage) s=L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)";
        PSECURITY_DESCRIPTOR p=nullptr;if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(s,SDDL_REVISION_1,&p,nullptr))fail("protected descriptor unavailable");
        sd.p=p;sa.lpSecurityDescriptor=p;
    }
};
struct Entry {Str path;bool dir;BY_HANDLE_FILE_INFORMATION id;};
// Record only objects exclusively created by this process under this unique root.
// Never enumerate or recursively erase children of an arbitrary directory.
struct Ledger {Str root;std::vector<Entry> created;};
std::mutex ledgerLock;std::vector<Ledger*> ledgers;std::vector<Entry> ownedDirectories;std::vector<Entry> ownedShortcuts;
void record(const Str&p,bool dir,HANDLE h){std::lock_guard<std::mutex> l(ledgerLock);Entry e{p,dir,info(h)};if(dir)ownedDirectories.push_back(e);for(auto a:ledgers)if(beneath(p,a->root)){a->created.push_back(e);break;}}
bool same(const BY_HANDLE_FILE_INFORMATION&a,const BY_HANDLE_FILE_INFORMATION&b){return a.dwVolumeSerialNumber==b.dwVolumeSerialNumber&&a.nFileIndexHigh==b.nFileIndexHigh&&a.nFileIndexLow==b.nFileIndexLow;}
void require_owned(const Str&p,HANDLE h){auto id=info(h);std::lock_guard<std::mutex> l(ledgerLock);for(const auto& e:ownedDirectories)if(eq(e.path,p)&&same(e.id,id))return;fail("not an instance-owned directory");}
void dispose(HANDLE h){FILE_DISPOSITION_INFO di{TRUE};if(!SetFileInformationByHandle(h,FileDispositionInfo,&di,sizeof(di)))fail("protected object busy");}
}
struct Guard::Impl {std::vector<Handle> held;};
Guard::Guard(std::unique_ptr<Impl> x) noexcept:p_(std::move(x)){}
Guard::~Guard()=default;Guard::Guard(Guard&&) noexcept=default;Guard& Guard::operator=(Guard&&) noexcept=default;
HANDLE Guard::native_handle() const noexcept{return !p_||p_->held.empty()?INVALID_HANDLE_VALUE:p_->held.back().h;}
namespace {
Guard pin(const Str& path,bool directory,DWORD extra=0,bool rootAsParent=false,bool shortcutChain=false) {
    auto v=chain(path);if(GetDriveTypeW(v.front().c_str())!=DRIVE_FIXED)fail("not a fixed drive");
    auto g=std::make_unique<Guard::Impl>();DWORD serial=0;
    for(size_t k=0;k<v.size();++k){
        const bool last=k+1==v.size(), dir=!last||directory;
        const DWORD access=READ_CONTROL|FILE_READ_ATTRIBUTES|(!dir?GENERIC_READ:0)|(last?extra:0);
        Handle h(CreateFileW(ext(v[k]).c_str(),access,dir?FILE_SHARE_READ|FILE_SHARE_WRITE:FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|(dir?FILE_FLAG_BACKUP_SEMANTICS:0),nullptr));
        if(k==0){wchar_t fs[64]{};DWORD flags=0;if(!GetVolumeInformationByHandleW(h.h,nullptr,0,&serial,nullptr,&flags,fs,64)||!eq(fs,L"NTFS")||!(flags&FILE_PERSISTENT_ACLS))fail("unsupported volume");}
        if(info(h.h).dwVolumeSerialNumber!=serial)fail("volume transition");
        // Only the volume root may admit unrelated sibling creation. Every non-root
        // ancestor, including custom install locations, must reject untrusted writes.
        check(h.h,v[k],dir,shortcutChain?last:(k!=0||(last&&!rootAsParent)));g->held.push_back(std::move(h));
    }
    return Guard(std::move(g));
}
}
Str program_files(){auto s=known();auto g=pin(s,true);return s;}
Guard pin_directory(const Str&p){return pin(p,true);} Guard pin_file(const Str&p){return pin(p,false);}
void require_protected_directory(const Str&p){(void)pin_directory(p);}void require_protected_file(const Str&p){(void)pin_file(p);}
Guard pin_internal_image(const Str& path){
    auto guard=pin_file(path);
    acl(guard.native_handle(),false,true,true);
    return guard;
}
Guard create_directory_new(const Str&p){
    auto parent=pin(parent_of(p),true,0,true);Security s(true);
    if(!CreateDirectoryW(ext(p).c_str(),&s.sa))fail("exclusive directory creation failed");
    auto g=pin_directory(p);record(p,true,g.native_handle());return g;
}
void ensure_child_directory(const Str&p){
    // Idempotent for already materialized manifest ancestors. This is not an
    // installer admission rule: the generation root itself MUST be exclusive.
    auto pp=parent_of(p);auto parent=pin_directory(pp);require_owned(pp,parent.native_handle());Security s(true);
    bool made=!!CreateDirectoryW(ext(p).c_str(),&s.sa);
    if(!made&&GetLastError()!=ERROR_ALREADY_EXISTS)fail("directory creation failed");
    auto g=pin_directory(p);if(made)record(p,true,g.native_handle());else require_owned(p,g.native_handle());
}
template<class F> void write_new(const Str&p,F body,bool shortcut=false,bool internalImage=false){
    auto pp=parent_of(p);auto parent=shortcut?pin(pp,true,0,false,true):pin_directory(pp);if(!shortcut)require_owned(pp,parent.native_handle());Security s(false,internalImage);
    Handle f(CreateFileW(ext(p).c_str(),GENERIC_WRITE|FILE_READ_ATTRIBUTES|READ_CONTROL|DELETE,0,&s.sa,CREATE_NEW,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    try{check(f.h,p,false,true);if(internalImage)acl(f.h,false,true,true);body(f.h);if(!FlushFileBuffers(f.h))fail("file flush failed");if(shortcut){std::lock_guard<std::mutex> l(ledgerLock);ownedShortcuts.push_back({p,false,info(f.h)});}else record(p,false,f.h);}
    catch(...){try{dispose(f.h);}catch(...){}throw;}
}
void write_bytes(HANDLE h,const void* data,size_t n){
    auto b=static_cast<const unsigned char*>(data);if(n&&!b)fail("missing file bytes");
    while(n){DWORD w=0;auto len=static_cast<DWORD>((std::min)(n,size_t(1u<<20)));if(!WriteFile(h,b,len,&w,nullptr)||w!=len)fail("short write");b+=w;n-=w;}
}
void create_internal_image(const Str&p,const void* data,size_t n){
    write_new(p,[&](HANDLE f){write_bytes(f,data,n);},false,true);
}
void create_file_new(const Str&p,const void* data,size_t n){write_new(p,[&](HANDLE f){write_bytes(f,data,n);});}
// Limited exception for first-install machine shortcuts only. No general
// write privilege into protected pre-existing directories.
Str common_programs(){return known_folder(FOLDERID_CommonPrograms);}
Str public_desktop(){return known_folder(FOLDERID_PublicDesktop);}
void check_shortcut_path(const Str&p){
    if(!eq(p,join(common_programs(),L"WWAxis.lnk"))&&!eq(p,join(public_desktop(),L"WWAxis.lnk")))fail("not an approved machine shortcut");
}
void create_machine_shortcut_new(const Str&p,const void* data,size_t n){
    check_shortcut_path(p);
    if(!n||n>1024*1024)fail("invalid shortcut size");
    write_new(p,[&](HANDLE f){write_bytes(f,data,n);},true);
}
Guard pin_machine_shortcut(const Str&p){check_shortcut_path(p);auto parent=pin(parent_of(p),true,0,false,true);return pin(p,false,0,false,true);}
void remove_machine_shortcut_owned(const Str&p,DWORD volume,DWORD high,DWORD low){
    check_shortcut_path(p);
    auto parent=pin(parent_of(p),true,0,false,true);
    auto g=pin(p,false,DELETE,false,true);
    auto id=info(g.native_handle());
    if(id.dwVolumeSerialNumber!=volume||id.nFileIndexHigh!=high||id.nFileIndexLow!=low)fail("shortcut identity changed");
    dispose(g.native_handle());
}
void remove_machine_shortcut_created(const Str&p){
    check_shortcut_path(p);
    auto parent=pin(parent_of(p),true,0,false,true);
    auto g=pin(p,false,DELETE,false,true);
    auto id=info(g.native_handle());
    std::lock_guard<std::mutex> l(ledgerLock);
    auto it=std::find_if(ownedShortcuts.begin(),ownedShortcuts.end(),[&](const Entry&e){return eq(e.path,p)&&same(e.id,id);});
    if(it==ownedShortcuts.end())fail("shortcut not owned by this transaction");
    dispose(g.native_handle());ownedShortcuts.erase(it);
}
void copy_file_new(const Str&p,HANDLE source){write_new(p,[&](HANDLE f){std::array<unsigned char,65536> b{};DWORD n;for(;;){if(!ReadFile(source,b.data(),static_cast<DWORD>(b.size()),&n,nullptr))fail("source read failed");if(!n)break;write_bytes(f,b.data(),n);}});}
struct Workspace::Impl {Ledger ledger;std::unique_ptr<Guard> root;Entry identity;bool keep=false;};
Workspace::Workspace(std::wstring_view purpose):p_(std::make_unique<Impl>()){
    if(purpose.empty()||purpose.size()>32)fail("invalid purpose");for(auto c:purpose)if(!((c>=L'a'&&c<=L'z')||(c>=L'A'&&c<=L'Z')||(c>=L'0'&&c<=L'9')||c==L'-'))fail("invalid purpose");
    GUID id{};wchar_t uuid[40]{};if(FAILED(CoCreateGuid(&id))||!StringFromGUID2(id,uuid,40))fail("instance ID unavailable");
    auto& p=p_->ledger.root;p=join(program_files(),L"WWAxis-"+Str(purpose)+L"-"+uuid);auto g=create_directory_new(p);
    p_->identity={p,true,info(g.native_handle())};p_->root=std::make_unique<Guard>(std::move(g));std::lock_guard<std::mutex> l(ledgerLock);ledgers.push_back(&p_->ledger);
}
const Str& Workspace::path()const noexcept{return p_->ledger.root;}
void Workspace::abandon()noexcept{p_->keep=true;}
Workspace::~Workspace(){
    try{
        {std::lock_guard<std::mutex> l(ledgerLock);ledgers.erase(std::remove(ledgers.begin(),ledgers.end(),&p_->ledger),ledgers.end());ownedDirectories.erase(std::remove_if(ownedDirectories.begin(),ownedDirectories.end(),[&](const Entry& e){return eq(e.path,p_->ledger.root)||beneath(e.path,p_->ledger.root);}),ownedDirectories.end());}
        if(p_->keep)return;
        auto erase=[](const Entry&e){try{auto g=pin(e.path,e.dir,DELETE);if(same(info(g.native_handle()),e.id))dispose(g.native_handle());}catch(...){/* retain uncertain residue */}};
        for(auto i=p_->ledger.created.rbegin();i!=p_->ledger.created.rend();++i)erase(*i);
        p_->root.reset();erase(p_->identity);
    }catch(...){/* cleanup cannot broaden ownership or trust */}
}
} // namespace wwaxis::trust
