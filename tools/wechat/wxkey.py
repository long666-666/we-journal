"""Windows 微信密钥抓取：复用 Murmur 随附的 ``wx_key.dll``。

实现思路来自 Murmur（MIT，Copyright (c) 2026 sgaofen）的
``cli/extract_key_dll.py``：把 DLL 装进正在运行的微信进程，等待微信登录时
调用 WCDB 的密钥设置函数，再通过 DLL 的 ``PollKeyData`` 取回 64 位十六进制
密钥。这里只保留本项目需要的最小部分，不依赖 Murmur 的 Python 后端。

注意：DLL 本身没有复制进本项目。默认从本机已安装的 Murmur 中查找，也可通过
``WEJOURNEY_WX_KEY_DLL`` 指定路径，或把 ``wx_key.dll`` 放到
``tools/wechat/native/``。
"""

from __future__ import annotations

import csv
import ctypes
import io
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Callable

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
KEY_PATTERN = re.compile(r"^[0-9a-fA-F]{64}$")
_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class WxKeyError(RuntimeError):
    """wx_key.dll 无法加载或无法安装 Hook。"""


def _project_wx_key() -> Path:
    return HERE / "native" / "wx_key.dll"


def _murmur_roots() -> list[tuple[Path, str]]:
    roots: list[tuple[Path, str]] = []
    configured = os.environ.get("MURMUR_HOME", "").strip()
    if configured:
        roots.append((Path(configured).expanduser(), "MURMUR_HOME"))
    # 用户当前布局：we_journal 与 murmur 安装目录同级；也覆盖常见的安装位置。
    for name in ("murmur", "Murmur"):
        roots.append((PROJECT_ROOT.parent / name, "murmur-install"))
    for env_name in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "APPDATA"):
        base = os.environ.get(env_name)
        if not base:
            continue
        for name in ("Programs/Murmur", "Programs/murmur", "Murmur", "murmur", "Murmur/etcli"):
            roots.append((Path(base) / name, "murmur-install"))
    return roots


def locate_wx_key_dll() -> tuple[Path | None, str | None]:
    """返回 (wx_key.dll 路径, 来源)。找不到时返回 (None, None)。"""
    explicit = os.environ.get("WEJOURNEY_WX_KEY_DLL", "").strip()
    if explicit:
        path = Path(explicit).expanduser()
        if path.is_file():
            return path.resolve(), "env"
    local = _project_wx_key()
    if local.is_file():
        return local.resolve(), "project"

    candidates: list[tuple[Path, str]] = []
    for root, source in _murmur_roots():
        # MURMUR_HOME 可以是安装目录、etcli 目录，也可以直接指向 _internal。
        candidates.extend([
            (root / "etcli" / "_internal" / "native" / "wx_key.dll", source),
            (root / "_internal" / "native" / "wx_key.dll", source),
            (root / "native" / "wx_key.dll", source),
            (root / "wx_key.dll", source),
        ])
    # 兼容通过 AppData/Local 的打包目录找到的安装。
    localapp = os.environ.get("LOCALAPPDATA")
    if localapp:
        candidates.append((Path(localapp) / "Programs" / "Murmur" / "etcli" / "_internal" / "native" / "wx_key.dll", "murmur-install"))

    seen: set[str] = set()
    for path, source in candidates:
        normalized = os.path.normcase(str(path))
        if normalized in seen:
            continue
        seen.add(normalized)
        try:
            if path.is_file():
                return path.resolve(), source
        except OSError:
            continue
    return None, None


def _run_hidden(command: list[str], timeout: float = 10) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        command,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=_CREATE_NO_WINDOW,
    )


def find_weixin_pids() -> list[int]:
    """列出正在运行的 Weixin.exe / WeChat.exe 的 PID（仅 Windows）。"""
    if sys.platform != "win32":
        return []
    pids: set[int] = set()
    for image in ("Weixin.exe", "WeChat.exe"):
        try:
            result = _run_hidden(["tasklist", "/FI", f"IMAGENAME eq {image}", "/FO", "CSV", "/NH"])
        except (OSError, subprocess.SubprocessError):
            continue
        for row in csv.reader(io.StringIO(result.stdout)):
            if len(row) < 2 or row[0].strip().lower() != image.lower():
                continue
            try:
                pids.add(int(row[1].strip()))
            except ValueError:
                continue
    return sorted(pids)


class WxKey:
    """Murmur ``wx_key.dll`` 导出函数的最小 ctypes 绑定。

    导出的 C++ bool 按单字节返回；ctypes 的 c_bool 与本机 MSVC 返回值约定一致。
    """

    def __init__(self, dll_path: Path | None = None):
        if sys.platform != "win32":
            raise WxKeyError("抓取微信密钥只支持 Windows。")
        if ctypes.sizeof(ctypes.c_void_p) != 8:
            raise WxKeyError("需要 64 位 Python 才能加载 64 位 wx_key.dll。")
        path = Path(dll_path) if dll_path else locate_wx_key_dll()[0]
        if path is None or not Path(path).is_file():
            raise WxKeyError("找不到 wx_key.dll。请安装 Murmur、设置 WEJOURNEY_WX_KEY_DLL，或把 DLL 放到 tools/wechat/native/。")
        self.path = Path(path).resolve()
        self._dll_dir_handle = os.add_dll_directory(str(self.path.parent)) if hasattr(os, "add_dll_directory") else None
        try:
            self.dll = ctypes.WinDLL(str(self.path))
        except OSError as exc:
            raise WxKeyError(f"加载 wx_key.dll 失败：{exc}") from exc
        self.dll.InitializeHook.argtypes = [ctypes.c_uint32]
        self.dll.InitializeHook.restype = ctypes.c_bool
        self.dll.PollKeyData.argtypes = [ctypes.c_char_p, ctypes.c_int32]
        self.dll.PollKeyData.restype = ctypes.c_bool
        self.dll.GetStatusMessage.argtypes = [ctypes.c_char_p, ctypes.c_int32, ctypes.POINTER(ctypes.c_int32)]
        self.dll.GetStatusMessage.restype = ctypes.c_bool
        self.dll.CleanupHook.argtypes = []
        self.dll.CleanupHook.restype = ctypes.c_bool
        self.dll.GetLastErrorMsg.argtypes = []
        self.dll.GetLastErrorMsg.restype = ctypes.c_char_p

    def install(self, pid: int) -> bool:
        return bool(self.dll.InitializeHook(int(pid)))

    def poll_key(self) -> str | None:
        buffer = ctypes.create_string_buffer(65)
        if self.dll.PollKeyData(buffer, 65):
            value = buffer.value.decode("ascii", errors="replace").strip()
            return value or None
        return None

    def poll_status(self) -> tuple[str, int] | None:
        buffer = ctypes.create_string_buffer(256)
        level = ctypes.c_int32(0)
        if self.dll.GetStatusMessage(buffer, 256, ctypes.byref(level)):
            value = buffer.value.decode("utf-8", errors="replace").strip()
            return (value, int(level.value)) if value else None
        return None

    def cleanup(self) -> bool:
        return bool(self.dll.CleanupHook())

    def last_error(self) -> str:
        pointer = self.dll.GetLastErrorMsg()
        return pointer.decode("utf-8", errors="replace") if pointer else ""


def hook_and_poll(pid: int, timeout: float, dll_path: Path | None = None,
                  status: Callable[[str], None] | None = None) -> str | None:
    """向指定 PID 安装 Hook 并轮询密钥。无论结果如何都会调用 CleanupHook。"""
    emit = status or (lambda _message: None)
    key_api = WxKey(dll_path)
    if not key_api.install(pid):
        message = key_api.last_error()
        raise WxKeyError(f"PID {pid} 安装 Hook 失败：{message or 'DLL 未返回错误信息（可能微信版本不受支持或权限级别不一致）'}")
    emit(f"PID {pid} Hook 已安装，正在等待微信登录事件…")
    deadline = time.monotonic() + timeout
    seen_status: set[str] = set()
    try:
        while time.monotonic() < deadline:
            for _ in range(5):
                item = key_api.poll_status()
                if item is None:
                    break
                message, _level = item
                if message not in seen_status:
                    seen_status.add(message)
                    emit(message)
            key = key_api.poll_key()
            if key and KEY_PATTERN.fullmatch(key):
                return key.lower()
            time.sleep(0.1)
    finally:
        key_api.cleanup()
    return None


def capture_key(timeout: float = 180, status: Callable[[str], None] | None = None) -> str:
    """尝试所有微信进程；成功返回 64 位十六进制密钥，超时抛 TimeoutError。"""
    emit = status or (lambda _message: None)
    if sys.platform != "win32":
        raise WxKeyError("抓取微信密钥只支持 Windows。")
    dll_path, source = locate_wx_key_dll()
    if dll_path is None:
        raise WxKeyError("找不到 wx_key.dll。请先安装 Murmur，或设置 WEJOURNEY_WX_KEY_DLL。")
    pids = find_weixin_pids()
    if not pids:
        raise WxKeyError("未检测到正在运行的微信进程 Weixin.exe。请先打开微信并停在登录页，不要关闭程序。")
    emit(f"使用 wx_key.dll（来源：{source or '未知'}）")
    deadline = time.monotonic() + timeout
    last_error = ""
    installed_any = False
    for pid in sorted(pids, reverse=True):
        remaining = deadline - time.monotonic()
        if remaining <= 0.5:
            break
        try:
            key = hook_and_poll(pid, remaining, dll_path=dll_path, status=emit)
        except WxKeyError as exc:
            last_error = str(exc)
            emit(last_error)
            continue
        installed_any = True
        if key:
            return key
    if last_error and not installed_any:
        raise WxKeyError(f"未能把 Hook 安装到任何微信进程：{last_error}")
    raise TimeoutError(f"等待 {int(timeout)} 秒仍未捕获到密钥。请确认 Hook 安装后又在微信里完成了一次登录。")
