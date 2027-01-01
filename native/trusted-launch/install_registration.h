#pragma once
#include <windows.h>
#include <memory>
#include <string>
#include <vector>
namespace wwaxis::install {
class Registration {
 struct State; std::unique_ptr<State> s;
public:
 Registration(); ~Registration();
 std::wstring previous_generation() const;
 void publish(const std::wstring&,bool desktopShortcut=false,bool preserveDesktop=false); void confirm(); void rollback();
 bool remove_current(const std::wstring&);
};
void install_uninstaller(HMODULE,const std::wstring&);
void install_launcher(HMODULE,const std::wstring&);
void install_machine_entry(HMODULE);
std::wstring registered_generation();
void seal_installed_files(const std::wstring&,const std::vector<std::wstring>&);
void remove_owned_payload(const std::wstring&);
}