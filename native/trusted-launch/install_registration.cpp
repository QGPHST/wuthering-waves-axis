#include "install_registration.h"
#include "secure_store.h"
#include <ktmw32.h>
#include <sddl.h>
#include <aclapi.h>
#include <algorithm>
#include <set>
#include <stdexcept>
#include <cstring>
#include <cstddef>
#include <cwctype>
#include <utility>
#include <shobjidl.h>
#include <objbase.h>
#include <bcrypt.h>
#pragma comment(lib,"KtmW32.lib")
#pragma comment(lib,"Advapi32.lib")
#pragma comment(lib,"Ole32.lib")
#pragma comment(lib,"Shell32.lib")
#pragma comment(lib,"Uuid.lib")
#pragma comment(lib,"Bcrypt.lib")
namespace wwaxis::install {
using S=std::wstring;
using namespace wwaxis::trust;
namespace {
constexpr auto guid=L"48aefec2-6db2-5bef-a9c0-e8adb5f955b7";
constexpr auto helper=L"Uninstall-WWAxis.exe";
constexpr auto catalog=L".wwaxis-owned-files";
constexpr auto tag=L"WWAxis.NativeRegistration.1";
[[noreturn]] void fail(const char* x){throw std::runtime_error(x);}
void ck(LONG x){if(x!=ERROR_SUCCESS)fail("Machine registration access failed");}
struct Key { HKEY k=nullptr; S path; Key()=default; Key(const Key&)=delete; Key(Key&& a) noexcept:k(a.k),path(std::move(a.path)){a.k=nullptr;} ~Key(){if(k)RegCloseKey(k);} };
struct Local {PVOID p=nullptr; ~Local(){if(p)LocalFree(p);} };
bool trusted(PSID s){if(!s||!IsValidSid(s))return false;
 if(IsWellKnownSid(s,WinLocalSystemSid)||IsWellKnownSid(s,WinBuiltinAdministratorsSid))return true;
 Local ti;return ConvertStringSidToSidW(L"S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464",&ti.p)&&EqualSid(s,ti.p);}
// These Windows parent-key ACEs do not grant access to our protected GUID keys.
// Never treat either SID as a trusted owner or extend the exception to a child.
bool systemParentAce(const S& path,PSID sid,DWORD mask,BYTE flags){
 if(path==L"HKLM\\SOFTWARE")
  return IsWellKnownSid(sid,WinCreatorOwnerSid) &&
         flags==CONTAINER_INHERIT_ACE && mask==KEY_ALL_ACCESS;
 if(path==L"HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall")
  return IsWellKnownSid(sid,WinTerminalServerSid) && flags==0 &&
         mask==(KEY_READ|KEY_SET_VALUE|KEY_CREATE_SUB_KEY|DELETE);
 return false;
}
void verifySecurity(const S& path,PSID owner,PACL acl){
 if(!trusted(owner)||!acl||!IsValidAcl(acl))fail("Untrusted machine registry owner or DACL");
 for(DWORD i=0;i<acl->AceCount;++i){void* raw=nullptr;if(!GetAce(acl,i,&raw))fail("Invalid registry ACE");
 auto* a=static_cast<ACCESS_ALLOWED_ACE*>(raw);if(a->Header.AceSize<offsetof(ACCESS_ALLOWED_ACE,SidStart)+8)fail("Truncated registry ACE"); if(a->Header.AceFlags&~(OBJECT_INHERIT_ACE|CONTAINER_INHERIT_ACE|NO_PROPAGATE_INHERIT_ACE|INHERIT_ONLY_ACE|INHERITED_ACE))fail("Unsupported registry ACE flags"); auto sid=reinterpret_cast<SID*>(&a->SidStart); if(GetSidLengthRequired(sid->SubAuthorityCount)>a->Header.AceSize- offsetof(ACCESS_ALLOWED_ACE,SidStart)||!IsValidSid(sid))fail("Invalid registry ACE SID"); if(a->Header.AceFlags&INHERIT_ONLY_ACE)continue;
 if(a->Header.AceType==ACCESS_DENIED_ACE_TYPE)continue;
 if(a->Header.AceType!=ACCESS_ALLOWED_ACE_TYPE)fail("Unsupported registry ACE");
 if((a->Mask&~(KEY_QUERY_VALUE|KEY_ENUMERATE_SUB_KEYS|KEY_NOTIFY|READ_CONTROL|SYNCHRONIZE|GENERIC_READ|GENERIC_EXECUTE))&&!trusted(sid)
    &&!systemParentAce(path,sid,a->Mask,a->Header.AceFlags))
  fail("Registry path is not protected");
 }
}
void verify(HKEY k,const S& path){
 PSID owner=nullptr;PACL acl=nullptr;Local sd;
 ck(GetSecurityInfo(k,SE_REGISTRY_KEY,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&acl,nullptr,&sd.p));
 verifySecurity(path,owner,acl);
 DWORD type=0,bytes=0;LONG result=RegQueryValueExW(k,L"SymbolicLinkValue",nullptr,&type,nullptr,&bytes);
 if(result!=ERROR_FILE_NOT_FOUND)fail("Registry link or unsupported registry object");}
struct Tx {HANDLE h=CreateTransaction(nullptr,nullptr,0,0,0,0,nullptr);
 Tx(){if(h==INVALID_HANDLE_VALUE)fail("Machine registry transactions unavailable");}
 ~Tx(){CloseHandle(h);} void commit(){if(!CommitTransaction(h))fail("Registry transaction commit failed");}};
Key open(Tx& t,const Key* base,const wchar_t* name,bool leaf,bool create,bool optional=false){
 HKEY parent=base?base->k:HKEY_LOCAL_MACHINE;
 Key x;x.path=(base?base->path:S(L"HKLM"))+L"\\"+name;
 try{
 REGSAM access=KEY_READ|KEY_WOW64_64KEY|(leaf?KEY_SET_VALUE:0);
 auto r=RegOpenKeyTransactedW(parent,name,REG_OPTION_OPEN_LINK,access,&x.k,t.h,nullptr);
 if(r==ERROR_FILE_NOT_FOUND&&create){Local desc; if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"O:BAG:BAD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)",SDDL_REVISION_1,&desc.p,nullptr))fail("Cannot form registry protection");
 SECURITY_ATTRIBUTES sa{sizeof(sa),desc.p,FALSE};DWORD disposition=0;
 ck(RegCreateKeyTransactedW(parent,name,0,nullptr,REG_OPTION_NON_VOLATILE,access,&sa,&x.k,&disposition,t.h,nullptr));
 if(disposition!=REG_CREATED_NEW_KEY)fail("Concurrent registry creation");
 }else if(r==ERROR_FILE_NOT_FOUND&&optional)return x;else ck(r);
 verify(x.k,x.path);return x;
 }catch(const std::runtime_error& e){
  // Only fixed ASCII components from endpoint(), never registry values.
  std::string label;
  for(wchar_t ch:x.path)label.push_back(static_cast<char>(ch));
  throw std::runtime_error(std::string(e.what())+" ["+label+"]");
 }
}
Key endpoint(Tx& t,bool arp,bool create){auto sw=open(t,nullptr,L"SOFTWARE",false,false);
 if(!arp)return open(t,&sw,guid,true,create,true);
 auto m=open(t,&sw,L"Microsoft",false,false);auto w=open(t,&m,L"Windows",false,false);
 auto v=open(t,&w,L"CurrentVersion",false,false);auto u=open(t,&v,L"Uninstall",false,false);
 return open(t,&u,guid,true,create,true);}
S value(HKEY k,const wchar_t* n){DWORD size=0,type=0;ck(RegQueryValueExW(k,n,nullptr,&type,nullptr,&size));
 if(type!=REG_SZ||size<2||size%2||size>65534)fail("Invalid registration value");
 std::vector<wchar_t>b(size/2);ck(RegQueryValueExW(k,n,nullptr,&type,reinterpret_cast<BYTE*>(b.data()),&size));
 if(b.back()!=0||wcslen(b.data())!=b.size()-1)fail("Malformed registration value");return b.data();}
void put(HKEY k,const wchar_t*n,const S&v){ck(RegSetValueExW(k,n,0,REG_SZ,reinterpret_cast<const BYTE*>(v.c_str()),static_cast<DWORD>((v.size()+1)*2)));}
S command(const S& g){return L"\""+g+L"\\"+helper+L"\"";}
bool valid_version(const S& v){if(v.empty()||v.size()>30)return false;unsigned dots=0,digits=0;for(auto ch:v){if(ch==L'.'){if(!digits)return false;++dots;digits=0;}else if(ch>=L'0'&&ch<=L'9'){++digits;}else return false;}return dots==2&&digits;}
constexpr auto protocol=L"WWAX-DISPATCH-1";
struct Entry {S dispatch,digest,start,desktop;};
S identity(HANDLE h);
S digest_bytes(const void* p,DWORD n){
 BCRYPT_ALG_HANDLE alg=nullptr;if(BCryptOpenAlgorithmProvider(&alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)<0)fail("SHA256 provider unavailable");
 struct Alg{BCRYPT_ALG_HANDLE h;~Alg(){BCryptCloseAlgorithmProvider(h,0);}} hold{alg};
 BYTE out[32];if(BCryptHash(alg,nullptr,0,const_cast<PUCHAR>(static_cast<const UCHAR*>(p)),n,out,sizeof(out))<0)fail("Dispatcher SHA256 failed");
 constexpr wchar_t hex[]=L"0123456789abcdef";S text;for(auto b:out){text+=hex[b>>4];text+=hex[b&15];}return text;}
S digest_file(HANDLE h){LARGE_INTEGER size{},zero{};if(!GetFileSizeEx(h,&size)||size.QuadPart<64||size.QuadPart>32*1024*1024||!SetFilePointerEx(h,zero,nullptr,FILE_BEGIN))fail("Invalid dispatcher image size");
 std::vector<BYTE> bytes(static_cast<size_t>(size.QuadPart));DWORD got=0;if(!ReadFile(h,bytes.data(),static_cast<DWORD>(bytes.size()),&got,nullptr)||got!=bytes.size())fail("Cannot read protected dispatcher");return digest_bytes(bytes.data(),got);}
void verify_dispatch(const Entry&e,HANDLE h){if(e.dispatch.empty()||identity(h)!=e.dispatch||e.digest.size()!=64||digest_file(h)!=e.digest)fail("Protected dispatcher identity or SHA256 mismatch");}
S stable_root(){return program_files()+L"\\WWAxis";}
S stable_path(){return stable_root()+L"\\WWAxisStart.exe";}
S shortcut_path(bool desktop){return (desktop?public_desktop():common_programs())+L"\\WWAxis.lnk";}
S current(Tx& t,S* version=nullptr,Entry* entry=nullptr){auto p=endpoint(t,false,false),a=endpoint(t,true,false);
 if(!a.k&&!p.k)return {};
 if(p.k&&!a.k){
 if(value(p.k,L"RegistrationScheme")!=tag||value(p.k,L"RegistrationActive")!=L"0"||RegQueryValueExW(p.k,L"InstallLocation",nullptr,nullptr,nullptr,nullptr)!=ERROR_FILE_NOT_FOUND||!value(p.k,L"StartIdentity").empty()||!value(p.k,L"DesktopIdentity").empty())fail("Partial or legacy machine registration; manual handling required");
 S id=value(p.k,L"DispatcherIdentity"),digest=value(p.k,L"DispatcherSHA256");if(id.empty()||digest.size()!=64||value(p.k,L"DispatcherProtocol")!=protocol)fail("Inactive dispatcher provenance incompatible");if(entry){entry->dispatch=id;entry->digest=digest;}return {};}
 if(!a.k||!p.k)fail("Partial or legacy machine registration; manual handling required");
 if(value(p.k,L"RegistrationScheme")!=tag||value(p.k,L"RegistrationActive")!=L"1"||value(a.k,L"RegistrationScheme")!=tag)fail("Legacy registration is not trusted");
 auto v=value(a.k,L"DisplayVersion");if(value(a.k,L"DisplayName")!=L"WWAxis"||!valid_version(v))fail("Unsupported machine registration version"); if(version)*version=v; S g=value(p.k,L"InstallLocation");if(g.empty()||value(a.k,L"InstallLocation")!=g||value(a.k,L"UninstallString")!=command(g))fail("Machine registration mismatch");if(value(p.k,L"DispatcherProtocol")!=protocol)fail("Dispatcher protocol migration required");if(entry){entry->dispatch=value(p.k,L"DispatcherIdentity");entry->digest=value(p.k,L"DispatcherSHA256");entry->start=value(p.k,L"StartIdentity");entry->desktop=value(p.k,L"DesktopIdentity");}return g;}
void apply(const S& from,const S& to,const S& version,const Entry& entry){Tx t;if(current(t)!=from)fail("Machine registration changed");
 if(!to.empty()){auto p=endpoint(t,false,true),a=endpoint(t,true,true);
 put(p.k,L"RegistrationScheme",tag);put(p.k,L"RegistrationActive",L"1");put(p.k,L"InstallLocation",to);put(p.k,L"DispatcherIdentity",entry.dispatch);put(p.k,L"DispatcherProtocol",protocol);put(p.k,L"DispatcherSHA256",entry.digest);put(p.k,L"StartIdentity",entry.start);put(p.k,L"DesktopIdentity",entry.desktop);
 put(a.k,L"RegistrationScheme",tag);put(a.k,L"InstallLocation",to);put(a.k,L"UninstallString",command(to));
 put(a.k,L"DisplayName",L"WWAxis");put(a.k,L"DisplayVersion",version);}
 else {auto p=endpoint(t,false,false),a=endpoint(t,true,false);
 DWORD subs=0,vals=0;for(HKEY k:{p.k,a.k}){ck(RegQueryInfoKeyW(k,nullptr,nullptr,nullptr,&subs,nullptr,nullptr,&vals,nullptr,nullptr,nullptr,nullptr));if(subs||vals!=(k==p.k?8u:5u))fail("Unknown registration data retained");}
 if(entry.dispatch.empty())fail("Inactive stable dispatcher identity missing"); ck(RegDeleteValueW(p.k,L"InstallLocation"));put(p.k,L"RegistrationActive",L"0");put(p.k,L"DispatcherIdentity",entry.dispatch);put(p.k,L"DispatcherProtocol",protocol);put(p.k,L"DispatcherSHA256",entry.digest);put(p.k,L"StartIdentity",L"");put(p.k,L"DesktopIdentity",L"");
 ck(RegDeleteKeyTransactedW(HKEY_LOCAL_MACHINE,(S(L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\")+guid).c_str(),KEY_WOW64_64KEY,0,t.h,nullptr));}
 t.commit();}
bool safe(const S& r){if(r.empty()||r.size()>30000||r.find_first_of(L"/:\"\r\n*?<>|")!=S::npos)return false;
 size_t at=0;while(at<=r.size()){auto j=r.find(L'\\',at);auto c=r.substr(at,j-at);if(c.empty()||c.back()==L'.'||c.back()==L' '||c==L"."||c==L"..")return false;for(auto ch:c)if(ch<32)return false;if(j==S::npos)break;at=j+1;}return true;}
}
struct Registration::State {HANDLE mutex=nullptr; S old,next,oldVersion;Entry oldEntry,newEntry;std::vector<S> created;bool pending=false;
 ~State(){if(mutex)CloseHandle(mutex);} };
Registration::Registration():s(std::make_unique<State>()){s->mutex=CreateMutexW(nullptr,FALSE,L"Global\\WWAxis-48aefec2-machine-registration-v1");
 if(!s->mutex||GetLastError()==ERROR_ALREADY_EXISTS)fail("Another machine registration is active");
 Tx t;s->old=current(t,&s->oldVersion,&s->oldEntry);if(!s->old.empty()){require_protected_directory(s->old);require_protected_file(s->old+L"\\"+helper);require_protected_file(s->old+L"\\"+catalog);}}
Registration::~Registration(){try{rollback();}catch(...){}}
S Registration::previous_generation()const{return s->old;}
namespace {
template<class T> struct Com {T* p=nullptr;~Com(){if(p)p->Release();} T* operator->()const{return p;}};
struct ComApartment {HRESULT r=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);ComApartment(){if(FAILED(r))fail("Cannot initialize shortcut serialization");}~ComApartment(){CoUninitialize();}};
void hr(HRESULT r){if(FAILED(r))fail("Cannot serialize fixed machine shortcut");}
std::vector<BYTE> make_shortcut(){
 ComApartment apartment;
 // Resolve the OS shell implementation from System32, not a registered per-user class.
 HMODULE shell=LoadLibraryExW(L"shell32.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
 if(!shell)fail("System shell link implementation unavailable");
 struct Module{HMODULE h;~Module(){FreeLibrary(h);}} module{shell};
 using GetClass=HRESULT(STDAPICALLTYPE*)(REFCLSID,REFIID,LPVOID*);
 auto getClass=reinterpret_cast<GetClass>(GetProcAddress(shell,"DllGetClassObject"));if(!getClass)fail("Shell link factory unavailable");
 Com<IClassFactory> factory;hr(getClass(CLSID_ShellLink,__uuidof(IClassFactory),reinterpret_cast<void**>(&factory.p)));
 Com<IShellLinkW> link;hr(factory->CreateInstance(nullptr,__uuidof(IShellLinkW),reinterpret_cast<void**>(&link.p)));
 hr(link->SetPath(stable_path().c_str()));hr(link->SetWorkingDirectory(stable_root().c_str()));hr(link->SetArguments(L""));hr(link->SetDescription(L"WWAxis"));hr(link->SetShowCmd(SW_SHOWNORMAL));
 Com<IPersistStream> persist;hr(link->QueryInterface(__uuidof(IPersistStream),reinterpret_cast<void**>(&persist.p)));
 Com<IStream> stream;hr(CreateStreamOnHGlobal(nullptr,TRUE,&stream.p));hr(persist->Save(stream.p,TRUE));
 STATSTG st{};hr(stream->Stat(&st,STATFLAG_NONAME));if(st.cbSize.HighPart||!st.cbSize.LowPart||st.cbSize.LowPart>1024*1024)fail("Invalid shortcut serialization");
 LARGE_INTEGER zero{};hr(stream->Seek(zero,STREAM_SEEK_SET,nullptr));std::vector<BYTE> bytes(st.cbSize.LowPart);ULONG got=0;
 hr(stream->Read(bytes.data(),static_cast<ULONG>(bytes.size()),&got));if(got!=bytes.size())fail("Incomplete shortcut serialization");return bytes;}
bool absent(const S& path){auto attr=GetFileAttributesW(path.c_str());if(attr!=INVALID_FILE_ATTRIBUTES)return false;DWORD error=GetLastError();if(error==ERROR_FILE_NOT_FOUND)return true;fail("Cannot determine protected entry status");}
S ensure_shortcut(const S& path,const S& previous,std::vector<S>& created){
 if(!absent(path)){auto guard=pin_machine_shortcut(path);if(previous.empty()||identity(guard.native_handle())!=previous)fail("Existing unknown shortcut left unchanged; administrator review required");return previous;}
 if(!previous.empty())fail("Previously registered shortcut is missing; administrator review required");
 auto bytes=make_shortcut();create_machine_shortcut_new(path,bytes.data(),bytes.size());created.push_back(path);auto guard=pin_machine_shortcut(path);return identity(guard.native_handle());}
void rollback_links(std::vector<S>& paths){bool failed=false;for(auto it=paths.rbegin();it!=paths.rend();++it){try{remove_machine_shortcut_created(*it);}catch(...){failed=true;}}paths.clear();if(failed)fail("Protected shortcut residue remains; administrator review required");}
void remove_link(const S&path,const S&id){
 if(id.empty())return;DWORD v=0,hi=0,lo=0; size_t at=0;auto parse=[&](){unsigned long long result=0;size_t first=at;while(at<id.size()&&id[at]>=L'0'&&id[at]<=L'9'){result=result*10+(id[at++]-L'0');if(result>0xffffffffULL)fail("Invalid shortcut identity");}if(first==at)fail("Invalid shortcut identity");return static_cast<DWORD>(result);};v=parse();if(at>=id.size()||id[at++]!=L':')fail("Invalid shortcut identity");hi=parse();if(at>=id.size()||id[at++]!=L':')fail("Invalid shortcut identity");lo=parse();if(at!=id.size())fail("Invalid shortcut identity");
 remove_machine_shortcut_owned(path,v,hi,lo);}
}
S registered_generation(){Tx t;Entry e;S g=current(t,nullptr,&e);if(g.empty())fail("WWAxis is not installed");
 auto root=pin_directory(stable_root()),exe=pin_file(stable_path());verify_dispatch(e,exe.native_handle());
 require_protected_directory(g);require_protected_file(g+L"\\InstalledLaunch.exe");return g;}
void install_machine_entry(HMODULE m){
 auto root=pin_directory(stable_root());auto r=FindResourceW(m,MAKEINTRESOURCEW(104),MAKEINTRESOURCEW(10));if(!r)fail("Missing stable dispatcher image");
 auto h=LoadResource(m,r);auto n=SizeofResource(m,r);const void* p=h?LockResource(h):nullptr;if(!p||n<64)fail("Invalid stable dispatcher image");
 Tx t;Entry e;S currentGeneration=current(t,nullptr,&e);S path=stable_path();
 if(absent(path)){if(!e.dispatch.empty()||!currentGeneration.empty())fail("Registered stable dispatcher missing");create_file_new(path,p,n);auto created=pin_file(path); auto key=endpoint(t,false,true);put(key.k,L"RegistrationScheme",tag);put(key.k,L"RegistrationActive",L"0");put(key.k,L"DispatcherIdentity",identity(created.native_handle()));put(key.k,L"DispatcherProtocol",protocol);auto expected=digest_bytes(p,n);if(digest_file(created.native_handle())!=expected)fail("New stable dispatcher SHA256 mismatch");put(key.k,L"DispatcherSHA256",expected);put(key.k,L"StartIdentity",L"");put(key.k,L"DesktopIdentity",L""); t.commit();return;}
 auto guard=pin_file(path);verify_dispatch(e,guard.native_handle());
}
void Registration::publish(const S& g,bool desktopShortcut,bool preserveDesktop){
 if(s->pending||g.empty()||g==s->old)fail("Invalid generation switch");
 auto dir=pin_directory(g),h=pin_file(g+L"\\"+helper),manifest=pin_file(g+L"\\"+catalog),launcher=pin_file(g+L"\\InstalledLaunch.exe"),dispatcher=pin_file(stable_path());
 s->next=g;{Tx t;Entry recorded;if(current(t,nullptr,&recorded)!=s->old)fail("Machine registration changed");verify_dispatch(recorded,dispatcher.native_handle());s->newEntry.dispatch=recorded.dispatch;s->newEntry.digest=recorded.digest;}
 try{
 s->newEntry.start=ensure_shortcut(shortcut_path(false),s->oldEntry.start,s->created);
 // Existing desktop choice is retained on update. Never delete an existing
 // shortcut in the publication transaction; explicit uninstall retires it.
 if(desktopShortcut||!s->oldEntry.desktop.empty())s->newEntry.desktop=ensure_shortcut(shortcut_path(true),s->oldEntry.desktop,s->created);
 (void)preserveDesktop;apply(s->old,g,L"1.1.1",s->newEntry);s->pending=true;
 }catch(...){rollback_links(s->created);throw;}}
void Registration::confirm(){s->pending=false;s->created.clear();}
void Registration::rollback(){if(s->pending){auto prior=s->oldEntry;if(s->old.empty()&&prior.dispatch.empty()){prior.dispatch=s->newEntry.dispatch;prior.digest=s->newEntry.digest;}apply(s->next,s->old,s->oldVersion,prior);s->pending=false;}rollback_links(s->created);}
bool Registration::remove_current(const S& g){if(g.empty()||g!=s->old||s->pending)fail("This is not the registered generation");Entry inactive;inactive.dispatch=s->oldEntry.dispatch;inactive.digest=s->oldEntry.digest;apply(g,{},L"1.1.1",inactive);
 bool residue=false;try{remove_link(shortcut_path(false),s->oldEntry.start);}catch(...){residue=true;}try{if(!s->oldEntry.desktop.empty())remove_link(shortcut_path(true),s->oldEntry.desktop);}catch(...){residue=true;}
 return !residue;}
void install_uninstaller(HMODULE m,const S& g){auto r=FindResourceW(m,MAKEINTRESOURCEW(102),MAKEINTRESOURCEW(10));if(!r)fail("Missing uninstall image");
 auto h=LoadResource(m,r);auto n=SizeofResource(m,r);auto p=h?LockResource(h):nullptr;if(!p||n<64)fail("Invalid uninstall image");create_file_new(g+L"\\"+helper,p,n);}
void install_launcher(HMODULE m,const S& g){auto r=FindResourceW(m,MAKEINTRESOURCEW(103),MAKEINTRESOURCEW(10));if(!r)fail("Missing installed launcher image");
 auto h=LoadResource(m,r);auto n=SizeofResource(m,r);auto p=h?LockResource(h):nullptr;if(!p||n<64)fail("Invalid installed launcher image");create_file_new(g+L"\\InstalledLaunch.exe",p,n);}
namespace { S identity(HANDLE h){BY_HANDLE_FILE_INFORMATION i{};if(!GetFileInformationByHandle(h,&i))fail("Missing installed identity");return std::to_wstring(i.dwVolumeSerialNumber)+L":"+std::to_wstring(i.nFileIndexHigh)+L":"+std::to_wstring(i.nFileIndexLow);} }
void seal_installed_files(const S& g,const std::vector<S>& files){S data=L"WWAXOWN2\n";bool hasLauncher=false; std::set<S> seen;for(auto r:files){
 std::replace(r.begin(),r.end(),L'/',L'\\');if(!safe(r)||!_wcsicmp(r.c_str(),helper)||!_wcsicmp(r.c_str(),catalog))fail("Invalid installed file record");
 S folded=r; for(auto& c:folded)c=static_cast<wchar_t>(towupper(c)); if(!seen.insert(folded).second)fail("Duplicate installed file"); if(folded==L"INSTALLEDLAUNCH.EXE")hasLauncher=true; auto pin=pin_file(g+L"\\"+r);data+=identity(pin.native_handle())+L"\t"+r+L"\n";if(data.size()>8*1024*1024)fail("Installed manifest too large");}
 if(files.empty()||!hasLauncher)fail("Missing installed launcher in catalog");create_file_new(g+L"\\"+catalog,data.data(),data.size()*2);}
void remove_owned_payload(const S&g){auto root=pin_directory(g);auto manifest=pin_file(g+L"\\"+catalog);LARGE_INTEGER n{};
 if(!GetFileSizeEx(manifest.native_handle(),&n)||n.QuadPart<20||n.QuadPart%2||n.QuadPart>16*1024*1024)fail("Invalid protected catalog size");
 S data(static_cast<size_t>(n.QuadPart/2),0);DWORD got=0;if(!ReadFile(manifest.native_handle(),data.data(),static_cast<DWORD>(n.QuadPart),&got,nullptr)||got!=n.QuadPart||data.rfind(L"WWAXOWN2\n",0)!=0)fail("Cannot read protected catalog");
 std::vector<std::pair<S,S>> file;std::set<S> dirs;size_t pos=9;while(pos<data.size()){auto end=data.find(L'\n',pos);if(end==S::npos)fail("Invalid protected catalog");auto tab=data.find(L'\t',pos);if(tab==S::npos||tab>=end)fail("Missing installed identity"); S id=data.substr(pos,tab-pos); S r=data.substr(tab+1,end-tab-1);if(!safe(r)||!_wcsicmp(r.c_str(),helper)||!_wcsicmp(r.c_str(),catalog))fail("Unsafe protected catalog entry");file.emplace_back(r,id);while(r.find_last_of(L'\\')!=S::npos){r.resize(r.find_last_of(L'\\'));dirs.insert(r);}pos=end+1;}
 bool residue=false;for(auto&r:file){S path=g+L"\\"+r.first;try{{auto guarded=pin_file(path);if(identity(guarded.native_handle())!=r.second)fail("Installed file identity changed");}if(!DeleteFileW((L"\\\\?\\"+path).c_str()))residue=true;}catch(...){residue=true;}}
 for(auto it=dirs.rbegin();it!=dirs.rend();++it){S path=g+L"\\"+*it;try{require_protected_directory(path);if(!RemoveDirectoryW((L"\\\\?\\"+path).c_str()))residue=true;}catch(...){residue=true;}}
 if(residue)fail("Protected files remain; close WWAxis and review the retired generation");}
}