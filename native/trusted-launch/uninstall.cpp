#include "install_registration.h"
#include "secure_store.h"
#include <cwctype>
#include <stdexcept>
int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR args,int){
 bool unregistered=false;
 try{
 if(!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32))throw std::runtime_error("Cannot restrict DLL search.");
 if(args&&*args)throw std::runtime_error("Uninstaller accepts no arguments.");
 std::wstring self(32768,0);DWORD n=GetModuleFileNameW(nullptr,self.data(),static_cast<DWORD>(self.size()));
 if(!n||n>=self.size())throw std::runtime_error("Cannot resolve uninstall image.");self.resize(n);
 auto cut=self.rfind(L'\\');if(cut==std::wstring::npos||self.substr(cut+1)!=L"Uninstall-WWAxis.exe")throw std::runtime_error("Unexpected uninstall image.");
 auto dir=self.substr(0,cut);auto leaf=dir.substr(dir.find_last_of(L'\\')+1);const std::wstring prefix=L"WWAxis-1.1.0-";
 if(leaf.size()!=prefix.size()+32||leaf.rfind(prefix,0)!=0)throw std::runtime_error("Unrecognized generation.");
 for(auto c:leaf.substr(prefix.size()))if(!((c>=L'0'&&c<=L'9')||(c>=L'a'&&c<=L'f')||(c>=L'A'&&c<=L'F')))throw std::runtime_error("Invalid generation identifier.");
 auto exe=wwaxis::trust::pin_file(self);wwaxis::install::Registration reg;
 if(dir!=reg.previous_generation())throw std::runtime_error("This generation is no longer registered.");
 if(MessageBoxW(nullptr,L"Uninstall WWAxis? Your profiles, settings, and backups will be kept.",L"WWAxis",MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION)!=IDYES)return ERROR_CANCELLED;
 bool linksRemoved=reg.remove_current(dir);unregistered=true;
 wwaxis::install::remove_owned_payload(dir); if(!linksRemoved)MessageBoxW(nullptr,L"An unverified or busy shortcut remains; no unknown file was deleted. Administrator review required.",L"WWAxis",MB_OK|MB_ICONWARNING);
 MessageBoxW(nullptr,(std::wstring(L"WWAxis was unregistered. The running uninstaller and its protected file list remain here for administrator review. The stable registered entry is now inactive. Older installations and user data were not removed.\n")+dir).c_str(),L"WWAxis",MB_OK);return 0;
 }catch(const std::exception& e){MessageBoxA(nullptr,unregistered?"WWAxis is unregistered. Protected residue remains; automated retry is not available. Administrator review required. User data have not been removed.":e.what(),"WWAxis uninstall stopped",MB_OK|MB_ICONWARNING);return 1;}
}