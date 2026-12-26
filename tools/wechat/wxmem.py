"""只读提取 Windows 微信 4.2.1.11 的数据库主密钥（不注入、不 Hook）。

微信登录后，Weixin.dll 会把主密钥的密文放在 ``global_config`` 对应的 cfg
对象里；XOR 材料编码在 Weixin.dll 的几组 movabs 立即数中。本模块用
OpenProcess(PROCESS_VM_READ) + ReadProcessMemory 只读定位 cfg，解出候选后
交给调用方用数据库第一页 HMAC 校验；绝不写目标进程，也不安装任何代码。

4.2.1.11 的布局与候选恢复算法参考社区逆向项目 wechatauto-replica
（Apache-2.0，https://github.com/fanyuantaier/wechatauto-replica）公开的
cfg 主密钥提取实现。偏移量与特征码与具体微信小版本绑定，微信更新后需要重采。
"""

from __future__ import annotations

import ctypes
import csv
import io
import os
import struct
import subprocess
import sys
from ctypes import wintypes
from pathlib import Path
from typing import Callable, Iterable

PAGE_SZ = 4096
MASTER_DLL_PATTERN = bytes.fromhex(
    "83ec404889d64889cb0f57c00f1142100f11024c8bb1c8020000"
    "4883b9d0020000107209488b9bb8020000eb074881c3b8020000"
    "4d85f60f880a0200004983fe10736d4c89761048c746180f0000"
    "000f10030f110648b8"
)
MASTER_DLL_VERIFY = (b"488944242048b8", b"488944242848b8", b"488944243048b8")
MASTER_XOR_CORE = bytes.fromhex("0fb64c0c2030")
CFG_LANDMARK = b"global_config"
CFG_PTR_BACKS = (0x130, 0x138)
CFG_OFFSET = 0x68
CFG_DWORD_OFF = 0x40
CFG_WXID_OFF = 0x48
CFG_CIPHER_OFF = 0x2B8
# 4.2.1.11：主密钥密文漂到 cfg+0x2F8；cfg 改由固定 RVA 的全局单例取得。
CFG_SINGLETON_RVA = 0xBCFBCE8
CFG_SING_OFF = 0x068
CFG_MASTER_CIPHER_OFF = 0x2F8
MODULE_READ_CHUNK = 8 * 1024 * 1024
USER_PTR_LIMIT = 0x800000000000
_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class WxMemError(RuntimeError):
    """读取微信进程或定位加密配置失败。"""


class _MODULEENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("th32ModuleID", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("GlblcntUsage", wintypes.DWORD),
        ("ProccntUsage", wintypes.DWORD),
        ("modBaseAddr", ctypes.c_void_p),
        ("modBaseSize", wintypes.DWORD),
        ("hModule", wintypes.HMODULE),
        ("szModule", ctypes.c_wchar * 256),
        ("szExePath", ctypes.c_wchar * 260),
    ]


def _kernel32():
    if sys.platform != "win32":
        raise WxMemError("只读内存提取只支持 Windows。")
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.OpenProcess.restype = wintypes.HANDLE
    k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL
    k32.ReadProcessMemory.argtypes = [
        wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    k32.ReadProcessMemory.restype = wintypes.BOOL
    k32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k32.Module32FirstW.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MODULEENTRY32W)]
    k32.Module32NextW.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MODULEENTRY32W)]
    return k32


def find_weixin_pids() -> list[int]:
    """返回 Weixin.exe / WeChat.exe 的 PID。只列进程，不打开句柄。"""
    if sys.platform != "win32":
        return []
    pids: set[int] = set()
    for image in ("Weixin.exe", "WeChat.exe"):
        try:
            result = subprocess.run(
                ["tasklist", "/FI", f"IMAGENAME eq {image}", "/FO", "CSV", "/NH"],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=10, creationflags=_CREATE_NO_WINDOW,
            )
            for fields in csv.reader(io.StringIO(result.stdout)):
                if len(fields) >= 2 and fields[0].strip().lower() == image.lower():
                    try:
                        pids.add(int(fields[1].strip()))
                    except ValueError:
                        pass
        except (OSError, subprocess.SubprocessError):
            continue
    return sorted(pids)


def _find_weixin_module(k32, pid: int) -> tuple[int, int, str] | None:
    snap = k32.CreateToolhelp32Snapshot(0x08 | 0x10, pid)  # TH32CS_SNAPMODULE | SNAPMODULE32
    invalid = ctypes.c_void_p(-1).value
    if not snap or snap == invalid:
        return None
    try:
        entry = _MODULEENTRY32W()
        entry.dwSize = ctypes.sizeof(entry)
        ok = k32.Module32FirstW(snap, ctypes.byref(entry))
        while ok:
            if entry.szModule and entry.szModule.lower() == "weixin.dll":
                return int(entry.modBaseAddr or 0), int(entry.modBaseSize), str(entry.szExePath or "")
            entry.dwSize = ctypes.sizeof(entry)
            ok = k32.Module32NextW(snap, ctypes.byref(entry))
    finally:
        k32.CloseHandle(snap)
    return None


def _extract_legacy_xor(data: bytes) -> bytes | None:
    hit = data.find(MASTER_DLL_PATTERN)
    if hit < 0:
        return None
    take = min(200, len(data) - hit)
    hex_text = data[hit:hit + take].hex()[len(MASTER_DLL_PATTERN) * 2:]
    material = ""
    for verify in MASTER_DLL_VERIFY:
        if len(hex_text) < 30 or hex_text[16:30] != verify.decode():
            return None
        material += hex_text[0:16]
        hex_text = hex_text[30:]
    if len(hex_text) < 16:
        return None
    material += hex_text[0:16]
    try:
        return bytes.fromhex(material)
    except ValueError:
        return None


def _extract_modern_candidates(data: bytes) -> list[tuple[bytes, int]]:
    """从特征码后的多组 movabs/store 序列恢复 (32 字节 XOR 材料, 密文槽偏移)。"""
    hit = data.find(MASTER_DLL_PATTERN)
    if hit < 0:
        return []
    out: list[tuple[bytes, int]] = []
    seen: set[tuple[bytes, int]] = set()
    i = hit
    end = min(len(data), hit + 0x800)
    while i + 60 <= end:
        if data[i:i + 2] != b"\x48\xb8":
            i += 1
            continue
        cursor = i
        material = bytearray()
        valid = True
        for slot in (0x20, 0x28, 0x30, 0x38):
            tail = bytes((0x48, 0x89, 0x44, 0x24, slot))
            if (cursor + 15 > len(data)
                    or data[cursor:cursor + 2] != b"\x48\xb8"
                    or data[cursor + 10:cursor + 15] != tail):
                valid = False
                break
            material += data[cursor + 2:cursor + 10]
            cursor += 15
        if not valid or len(material) != 32:
            i += 1
            continue
        cipher_off = -1
        for j in range(max(0, i - 0x300), i - 11):
            if data[j:j + 3] != b"\x4c\x8b\xb1":  # mov r14,[rcx+disp]
                continue
            sz_off = struct.unpack_from("<I", data, j + 3)[0]
            for k in range(j + 7, min(i - 6, j + 21)):
                if data[k:k + 3] != b"\x48\x83\xb9":  # cmp qword [rcx+disp],imm8
                    continue
                cap_off = struct.unpack_from("<I", data, k + 3)[0]
                if cap_off == sz_off + 8:
                    cipher_off = sz_off - 0x10
            if cipher_off >= 0:
                break
        if cipher_off >= 0:
            core_hit = data.find(MASTER_XOR_CORE, cursor)
            if 0 <= core_hit - cursor <= 0x500:
                item = (bytes(material), cipher_off)
                if item not in seen:
                    seen.add(item)
                    out.append(item)
        i = cursor
    return out


def _looks_like_hex_text(blob: bytes) -> bool:
    return len(blob) == 32 and all(value in b"0123456789abcdefABCDEF" for value in blob)


def _read_remote_string(read, address: int) -> str:
    size_buf = read(address + 16, 8)
    if not size_buf:
        return ""
    size = struct.unpack_from("<Q", size_buf)[0]
    if size <= 0 or size > 0x7FFFFFFF:
        return ""
    if size <= 15:
        data = read(address, size)
    else:
        pointer = read(address, 8)
        if not pointer:
            return ""
        data = read(struct.unpack_from("<Q", pointer)[0], size)
    return data[:size].decode("utf-8", "replace") if data else ""


def _read_remote_bytes(read, address: int) -> bytes | None:
    """读取 MSVC x64 std::string 的原始字节（SSO 或堆指针）。"""
    size_buf = read(address + 16, 8)
    if not size_buf:
        return None
    size = struct.unpack_from("<Q", size_buf)[0]
    if size <= 0 or size > 0x400:
        return None
    cap_buf = read(address + 24, 4)
    capacity = struct.unpack_from("<I", cap_buf)[0] if cap_buf else 0
    if (capacity | 0xF) == 0xF:
        data = read(address, size)
    else:
        pointer = read(address, 8)
        if not pointer:
            return None
        data = read(struct.unpack_from("<Q", pointer)[0], size)
    return data[:size] if data and len(data) == size else None


def _find_cfg(k32, read, base: int, image_size: int) -> int:
    # 4.2.1.11：全局单例槽 → [singleton+0x68] → cfg
    pointer_buf = read(base + CFG_SINGLETON_RVA, 8)
    if pointer_buf:
        singleton = struct.unpack_from("<Q", pointer_buf)[0]
        if 0x10000 <= singleton < USER_PTR_LIMIT:
            cfg_buf = read(singleton + CFG_SING_OFF, 8)
            if cfg_buf:
                cfg = struct.unpack_from("<Q", cfg_buf)[0]
                if 0x10000 <= cfg < USER_PTR_LIMIT:
                    return cfg

    # 旧版本回退：在 Weixin.dll 的内存映像中找 std::string "global_config" 地标。
    chunks: list[bytes] = []
    for off in range(0, image_size, MODULE_READ_CHUNK):
        part = read(base + off, min(MODULE_READ_CHUNK, image_size - off))
        if not part:
            break
        chunks.append(part)
    image = b"".join(chunks)
    if not image:
        return 0
    pos = -1
    phase = (len(image) - 8) % 8
    search_end = len(image)
    while True:
        idx = image.rfind(CFG_LANDMARK, 0, search_end)
        if idx < 0:
            break
        size_off = idx + 16
        if (size_off % 8 == phase and size_off + 12 <= len(image)
                and struct.unpack_from("<I", image, size_off)[0] == len(CFG_LANDMARK)):
            capacity = struct.unpack_from("<I", image, size_off + 8)[0]
            if capacity and (capacity | 0xF) == 0xF:
                pos = size_off
                break
        search_end = idx
    if pos < 0:
        return 0
    for back in CFG_PTR_BACKS:
        v18_buf = read(base + pos - back, 8)
        if not v18_buf:
            continue
        v18 = struct.unpack_from("<Q", v18_buf)[0]
        if not v18:
            continue
        cfg_buf = read(v18 + CFG_OFFSET, 8)
        if not cfg_buf:
            continue
        cfg = struct.unpack_from("<Q", cfg_buf)[0]
        if 0x10000 <= cfg < USER_PTR_LIMIT:
            return cfg
    return 0


def extract_master_key(pid: int, validate: Callable[[str], bool] | None = None) -> tuple[str, int, str] | None:
    """从一个 Weixin.exe 进程读取 (主密钥hex, cfgDword, wxid)。

    只读操作：OpenProcess(PROCESS_VM_READ|PROCESS_QUERY_INFORMATION) 后调用
    ReadProcessMemory。提供 ``validate`` 时，只返回通过密码学校验的候选。
    微信未登录、版本不同或权限不足时返回 None。
    """
    if sys.platform != "win32":
        return None
    k32 = _kernel32()
    module = _find_weixin_module(k32, pid)
    if not module:
        return None
    base, module_size, dll_path = module
    if not base or not dll_path or not (0 < module_size < 0x40000000):
        return None
    try:
        dll_data = Path(dll_path).read_bytes()
    except OSError:
        return None
    handle = k32.OpenProcess(0x0010 | 0x0400, False, pid)
    if not handle:
        return None

    def read(address: int, size: int) -> bytes | None:
        buffer = ctypes.create_string_buffer(size)
        transferred = ctypes.c_size_t(0)
        if k32.ReadProcessMemory(handle, ctypes.c_void_p(address), buffer, size, ctypes.byref(transferred)) and transferred.value == size:
            return buffer.raw[:size]
        return None

    try:
        cfg = _find_cfg(k32, read, base, module_size)
        if not cfg:
            return None
        dword_buf = read(cfg + CFG_DWORD_OFF, 4)
        cfg_dword = struct.unpack_from("<I", dword_buf)[0] if dword_buf else 0
        wxid = _read_remote_string(read, cfg + CFG_WXID_OFF)

        candidates: list[tuple[bytes, int]] = []
        seen: set[tuple[bytes, int]] = set()
        legacy = _extract_legacy_xor(dll_data)
        if legacy:
            candidates.append((legacy, CFG_CIPHER_OFF))
            seen.add((legacy, CFG_CIPHER_OFF))
        for material, offset in _extract_modern_candidates(dll_data):
            if (material, offset) not in seen:
                seen.add((material, offset))
                candidates.append((material, offset))
        if not any(offset == CFG_MASTER_CIPHER_OFF for _, offset in candidates):
            candidates.append((b"", CFG_MASTER_CIPHER_OFF))

        fallback: tuple[str, int, str] | None = None
        for material, offset in candidates:
            cipher = _read_remote_bytes(read, cfg + offset)
            if not cipher or len(cipher) != 32 or len(material) != 32:
                continue
            master = bytes(a ^ b for a, b in zip(cipher, material))
            if _looks_like_hex_text(master):
                continue  # 该槽是图片摘要一类的 ASCII 文本，不是 dbKey
            candidate_hex = master.hex()
            if validate is not None:
                try:
                    if validate(candidate_hex):
                        return candidate_hex, cfg_dword, wxid
                except Exception:
                    continue
            elif fallback is None:
                fallback = (candidate_hex, cfg_dword, wxid)
        return fallback
    finally:
        k32.CloseHandle(handle)


def extract_master_key_from_any(validate: Callable[[str], bool] | None = None,
                                pids: Iterable[int] | None = None,
                                status: Callable[[str], None] | None = None) -> tuple[str, int, str] | None:
    emit = status or (lambda _message: None)
    candidates = list(pids) if pids is not None else find_weixin_pids()
    if not candidates:
        return None
    for pid in sorted(set(int(pid) for pid in candidates), reverse=True):
        emit(f"尝试只读提取微信进程 PID {pid} 的主密钥…")
        try:
            found = extract_master_key(pid, validate=validate)
        except WxMemError as exc:
            emit(str(exc))
            continue
        if found:
            return found
    return None
