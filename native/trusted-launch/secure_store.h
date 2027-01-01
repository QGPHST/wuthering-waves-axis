#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <cstddef>
#include <memory>
#include <string>
#include <string_view>
namespace wwaxis::trust {
class Guard {
public:
    struct Impl;
    explicit Guard(std::unique_ptr<Impl>) noexcept;
    ~Guard();
    Guard(Guard&&) noexcept;
    Guard& operator=(Guard&&) noexcept;
    Guard(const Guard&) = delete;
    Guard& operator=(const Guard&) = delete;
    HANDLE native_handle() const noexcept;
private:
    std::unique_ptr<Impl> p_;
};
std::wstring program_files();
Guard pin_directory(const std::wstring&);
Guard pin_file(const std::wstring&);
Guard pin_internal_image(const std::wstring&);
void create_internal_image(const std::wstring&,const void*,std::size_t);
void require_protected_directory(const std::wstring&);
void require_protected_file(const std::wstring&);
Guard create_directory_new(const std::wstring&);
void ensure_child_directory(const std::wstring&);
void create_file_new(const std::wstring&,const void*,std::size_t);
void copy_file_new(const std::wstring& destination,HANDLE readableSource);
// Machine-known folders and precisely scoped WWAxis.lnk operations.
std::wstring common_programs();
std::wstring public_desktop();
Guard pin_machine_shortcut(const std::wstring&);
void create_machine_shortcut_new(const std::wstring&,const void*,std::size_t);
void remove_machine_shortcut_created(const std::wstring&);
// Caller must source expected volume/file identity only from previously
// authenticated, protected machine registration; never user or CLI input.
void remove_machine_shortcut_owned(const std::wstring&,DWORD volume,DWORD high,DWORD low);
class Workspace {
public:
    explicit Workspace(std::wstring_view purpose);
    ~Workspace();
    Workspace(const Workspace&) = delete;
    Workspace& operator=(const Workspace&) = delete;
    const std::wstring& path() const noexcept;
    void abandon() noexcept;
private:
    struct Impl;
    std::unique_ptr<Impl> p_;
};
}