#pragma once
#include <windows.h>
#include <string>
#include <cstdint>
#include <vector>

namespace wwaxis::trust {
// image must be the already mapped, trusted launcher image. root is a fresh
// protected directory owned by the caller, not a user-selected path.
std::vector<std::wstring> extract_payload(HMODULE image, const std::wstring& root, void(*progress)(uint32_t,uint32_t)=nullptr);
}
