'use strict';

// Native SDL3 + Koffi loading for the read-only gamepad service.
// This module never injects input or includes virtual-device functions.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SDL_VERSION = 3004022; // SDL 3.4.22
const SDL_DLL_NAME = 'SDL3.dll';
const SDL_DLL_SHA256 = '6cffcf8abea2d0368ac7685e1e9bdf02a4f8d02bc33f623801f5898de70c9aa1';
const KOFFI_VERSION = '3.5.1';
const SDL_RESOURCE_SUBDIR = 'gamepad';
const SDL_HINT_BACKGROUND = 'SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS';
const SDL_INIT_GAMEPAD = 0x2000;
const MAX_DEVICES = 64;
const EVENT_BUFFER_SIZE = 128;
const SIGNATURES = Object.freeze([
  'int SDL_GetVersion()',
  'str SDL_GetError()',
  'bool SDL_SetHint(str, str)',
  'str SDL_GetHint(str)',
  'bool SDL_InitSubSystem(uint32_t)',
  'void SDL_Quit()',
  'void SDL_free(void *)',
  'void *SDL_GetGamepads(_Out_ int *)',
  'void *SDL_OpenGamepad(uint32_t)',
  'bool SDL_GamepadConnected(void *)',
  'void SDL_CloseGamepad(void *)',
  'void SDL_UpdateGamepads()',
  'bool SDL_GetGamepadButton(void *, int)',
  'int16_t SDL_GetGamepadAxis(void *, int)',
  'bool SDL_PollEvent(_Out_ void *)',
  'str SDL_GetGamepadNameForID(uint32_t)',
  'int SDL_GetGamepadTypeForID(uint32_t)',
  'uint16_t SDL_GetGamepadVendorForID(uint32_t)',
  'uint16_t SDL_GetGamepadProductForID(uint32_t)'
]);

const cachedBindings = new Map();

function fail(code, message) {
  return { ok: false, code, message };
}

function isInside(filePath, rootDir) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(filePath));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolveSdlLocation(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const allowDev = opts.allowDevPath === true;
  const resourcesPath = typeof opts.resourcesPath === 'string' && opts.resourcesPath
    ? path.resolve(opts.resourcesPath)
    : (typeof process.resourcesPath === 'string' && process.resourcesPath ? path.resolve(process.resourcesPath) : '');
  if (opts.sdlPath !== undefined) {
    if (typeof opts.sdlPath !== 'string' || !opts.sdlPath || opts.sdlPath.includes('\0')) {
      return fail('untrusted_sdl_path', 'SDL3 原生库路径无效');
    }
    if (!path.isAbsolute(opts.sdlPath)) {
      return fail('untrusted_sdl_path', 'SDL3 原生库路径必须是绝对路径');
    }
    const candidate = path.resolve(opts.sdlPath);
    if (path.basename(candidate).toLowerCase() !== SDL_DLL_NAME.toLowerCase()) {
      return fail('untrusted_sdl_path', 'SDL3 原生库文件名不匹配');
    }
    if (!allowDev) {
      const trustedRoot = resourcesPath ? path.join(resourcesPath, SDL_RESOURCE_SUBDIR) : '';
      if (!trustedRoot || !isInside(candidate, trustedRoot)) {
        return fail('untrusted_sdl_path', 'SDL3 原生库必须位于应用资源目录');
      }
    }
    return { ok: true, path: candidate };
  }
  if (!resourcesPath) return fail('sdl_missing', '未找到 SDL3 原生组件（资源目录不可用）');
  return { ok: true, path: path.join(resourcesPath, SDL_RESOURCE_SUBDIR, SDL_DLL_NAME) };
}

function verifySdlFile(dllPath) {
  let stat;
  try {
    stat = fs.lstatSync(dllPath);
  } catch (err) {
    return fail('sdl_missing', '未找到 SDL3 原生组件');
  }
  if (stat.isSymbolicLink()) return fail('untrusted_sdl_path', 'SDL3 原生组件不能是符号链接');
  if (!stat.isFile()) return fail('sdl_missing', 'SDL3 原生组件不可用');
  let bytes;
  try {
    bytes = fs.readFileSync(dllPath);
  } catch (err) {
    const code = err && (err.code === 'EACCES' || err.code === 'EPERM') ? 'sdl_permission_denied' : 'sdl_unreadable';
    return fail(code, 'SDL3 原生组件无法读取');
  }
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (digest !== SDL_DLL_SHA256) {
    return fail('sdl_hash_mismatch', 'SDL3 原生组件完整性校验失败');
  }
  return { ok: true, size: bytes.length, sha256: digest };
}

function loadKoffi(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const allowDev = opts.allowDevPath === true;
  let koffi = null;
  if (opts.koffi && typeof opts.koffi === 'object') {
    koffi = opts.koffi;
  } else if (opts.koffiPath !== undefined && opts.koffiPath !== null) {
    if (!allowDev || typeof opts.koffiPath !== 'string' || !opts.koffiPath) {
      return fail('untrusted_koffi_path', 'Koffi 模块路径不被信任');
    }
    if (!path.isAbsolute(opts.koffiPath)) {
      return fail('untrusted_koffi_path', 'Koffi 模块路径必须是绝对路径');
    }
    try {
      koffi = require(path.resolve(opts.koffiPath));
    } catch (err) {
      return fail('koffi_missing', 'Koffi 原生模块加载失败');
    }
  } else {
    try {
      koffi = require('koffi');
    } catch (err) {
      return fail('koffi_missing', '缺少 Koffi 原生模块');
    }
  }
  if (!koffi || typeof koffi.load !== 'function' || koffi.version !== KOFFI_VERSION) {
    return fail('koffi_version_mismatch', `Koffi 版本不匹配（需要 ${KOFFI_VERSION}）`);
  }
  return { ok: true, koffi };
}

function unloadLib(lib) {
  if (!lib) return;
  try {
    if (typeof lib.unload === 'function') lib.unload();
  } catch (err) {
    // Ignore unload cleanup errors.
  }
}

function loadNative(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const platform = opts.platform || process.platform;
  const arch = opts.arch || process.arch;
  if (platform !== 'win32' || arch !== 'x64') {
    return fail('unsupported_platform', '手柄原生服务仅支持 Windows x64');
  }
  const location = resolveSdlLocation(opts);
  if (!location.ok) return location;
  const verified = verifySdlFile(location.path);
  if (!verified.ok) return verified;
  const koffiResult = loadKoffi(opts);
  if (!koffiResult.ok) return koffiResult;
  const cacheKey = location.path.toLowerCase();
  if (cachedBindings.has(cacheKey)) {
    return { ok: true, binding: cachedBindings.get(cacheKey), cached: true };
  }
  let lib = null;
  try {
    lib = koffiResult.koffi.load(location.path);
  } catch (err) {
    return fail('sdl_load_failed', 'SDL3 原生组件加载失败');
  }
  if (!lib || typeof lib.func !== 'function') {
    unloadLib(lib);
    return fail('sdl_load_failed', 'SDL3 原生组件接口不可用');
  }
  const api = {};
  for (const signature of SIGNATURES) {
    const match = /SDL_(\w+)/.exec(signature);
    const name = match ? match[1] : '';
    try {
      api[name] = lib.func(signature);
    } catch (err) {
      unloadLib(lib);
      return fail('sdl_symbol_missing', 'SDL3 原生组件缺少所需接口');
    }
  }
  let version = 0;
  try {
    version = Number(api.GetVersion());
  } catch (err) {
    unloadLib(lib);
    return fail('sdl_load_failed', 'SDL3 原生组件版本信息读取失败');
  }
  if (version !== SDL_VERSION) {
    unloadLib(lib);
    return fail('sdl_version_mismatch', 'SDL3 原生组件版本不匹配（需要 3.4.22）');
  }
  const binding = { path: location.path, lib, api, koffi: koffiResult.koffi, version };
  cachedBindings.set(cacheKey, binding);
  return { ok: true, binding, cached: false };
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function createNativeSdl(options) {
  const loaded = loadNative(options);
  if (!loaded.ok) return loaded;
  const { binding } = loaded;
  const { api, koffi } = binding;
  const eventBuffer = Buffer.alloc(EVENT_BUFFER_SIZE);
  const stats = { opens: 0, closes: 0, enumerations: 0, frees: 0, polls: 0 };
  let initialized = false;

  function sdlError(fallback) {
    let detail = '';
    try {
      detail = api.GetError() || '';
    } catch (err) {
      detail = '';
    }
    const cleaned = String(detail).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
    return cleaned ? `${fallback}: ${cleaned}` : fallback;
  }

  const sdl = {
    version: binding.version,
    init() {
      if (initialized) return true;
      let hintOk = false;
      try {
        hintOk = !!api.SetHint(SDL_HINT_BACKGROUND, '1');
      } catch (err) {
        throw codedError('init_failed', '设置手柄后台输入选项失败');
      }
      if (!hintOk) throw codedError('init_failed', sdlError('设置手柄后台输入选项失败'));
      let initOk = false;
      try {
        initOk = !!api.InitSubSystem(SDL_INIT_GAMEPAD);
      } catch (err) {
        throw codedError('init_failed', '初始化手柄子系统失败');
      }
      if (!initOk) throw codedError('init_failed', sdlError('初始化手柄子系统失败'));
      initialized = true;
      return true;
    },
    quit() {
      if (!initialized) return;
      initialized = false;
      try {
        api.Quit();
      } catch (err) {
        // SDL cleanup errors are ignored on shutdown.
      }
    },
    poll() {
      stats.polls += 1;
      let drained = 0;
      while (drained < 256) {
        let hasEvent = false;
        try {
          hasEvent = !!api.PollEvent(eventBuffer);
        } catch (err) {
          throw codedError('runtime_error', 'SDL3 事件轮询失败');
        }
        if (!hasEvent) break;
        drained += 1;
      }
      try {
        api.UpdateGamepads();
      } catch (err) {
        throw codedError('runtime_error', 'SDL3 手柄状态更新失败');
      }
    },
    listIds() {
      stats.enumerations += 1;
      const count = [0];
      let pointer = null;
      try {
        pointer = api.GetGamepads(count);
        if (!pointer) return [];
        const total = Number(count[0]);
        if (!Number.isInteger(total) || total < 0 || total > MAX_DEVICES) {
          throw codedError('enumerate_failed', '手柄枚举结果异常');
        }
        if (total === 0) return [];
        const ids = koffi.decode(pointer, 'uint32_t', total);
        return Array.from(ids, value => Number(value)).filter(id => Number.isInteger(id) && id > 0);
      } catch (err) {
        if (err && err.code) throw err;
        throw codedError('enumerate_failed', '手柄枚举失败');
      } finally {
        if (pointer) {
          try {
            api.free(pointer);
            stats.frees += 1;
          } catch (err) {
            // Free errors are counted as missing frees via stats.
          }
        }
      }
    },
    describeId(id) {
      let name = '';
      let type = 0;
      let vendor = 0;
      let product = 0;
      try {
        name = api.GetGamepadNameForID(id);
      } catch (err) {
        name = '';
      }
      try {
        type = Number(api.GetGamepadTypeForID(id));
      } catch (err) {
        type = 0;
      }
      try {
        vendor = Number(api.GetGamepadVendorForID(id));
      } catch (err) {
        vendor = 0;
      }
      try {
        product = Number(api.GetGamepadProductForID(id));
      } catch (err) {
        product = 0;
      }
      return { name, type, vendor, product };
    },
    open(id) {
      let handle = null;
      try {
        handle = api.OpenGamepad(id);
      } catch (err) {
        throw codedError('open_failed', '打开手柄失败');
      }
      if (!handle) throw codedError('open_failed', sdlError('打开手柄失败'));
      stats.opens += 1;
      return handle;
    },
    isConnected(handle) {
      if (!handle) return false;
      try {
        return !!api.GamepadConnected(handle);
      } catch (err) {
        throw codedError('runtime_error', '读取手柄连接状态失败');
      }
    },
    close(handle) {
      if (!handle) return;
      try {
        api.CloseGamepad(handle);
      } catch (err) {
        // Closing a disconnected handle is best effort.
      } finally {
        stats.closes += 1;
      }
    },
    readButton(handle, index) {
      try {
        return !!api.GetGamepadButton(handle, index);
      } catch (err) {
        throw codedError('runtime_error', '读取手柄按钮失败');
      }
    },
    readAxis(handle, index) {
      try {
        const value = Number(api.GetGamepadAxis(handle, index));
        return Number.isFinite(value) ? value : 0;
      } catch (err) {
        throw codedError('runtime_error', '读取手柄轴失败');
      }
    },
    getHintValue() {
      try {
        const value = api.GetHint(SDL_HINT_BACKGROUND);
        return value === undefined || value === null ? null : String(value);
      } catch (err) {
        return null;
      }
    },
    getStats() {
      return Object.assign({}, stats, { initialized });
    }
  };

  return { ok: true, sdl, binding, cached: !!loaded.cached };
}

module.exports = {
  SDL_VERSION,
  SDL_DLL_NAME,
  SDL_DLL_SHA256,
  SDL_DLL_SIZE: 2876416,
  KOFFI_VERSION,
  SDL_RESOURCE_SUBDIR,
  SDL_DLL_RELATIVE_PATH: 'gamepad/SDL3.dll',
  SDL_HINT_BACKGROUND,
  SDL_INIT_GAMEPAD,
  MAX_DEVICES,
  resolveSdlLocation,
  verifySdlFile,
  loadKoffi,
  loadNative,
  createNativeSdl
};
