"""本机微信：抓取密钥 → 快照数据库 → 解密 → 导出为 wejourney 的统一档案。

只读取本机、当前 Windows 用户自己的微信 4.x 数据。密钥抓取复用已安装
Murmur 随附的 ``wx_key.dll``（见 wxkey.py）；数据库解密和聊天导出复用本目录
已有的 decrypt.py / export.py，因此输出与「导入聊天 → JSON」完全同形：

    {"contacts": [{id, name, kind}, ...], "messages": [{id, contactId, at, sender, text, ...}, ...]}

这个模块是 tools/wechat/run.mjs 和 server/wechatSource.mjs 的共同后端。
标准输出只写一行 JSON；进度写到标准错误。任何输出都不包含密钥本身。
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import shutil
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

CST = timezone(timedelta(hours=8))
KEY_PATTERN = re.compile(r"^[0-9a-f]{64}$")
SAFE_NAME = re.compile(r"[^A-Za-z0-9_.-]+")
_HEX_SUFFIX = re.compile(r"_[0-9a-zA-Z]{4}$")
_IGNORED_ACCOUNTS = {"all_users", "allusers", "backup", "applet", "appbrand", "temp", "cache", "crash"}


class LocalError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def log(message: str) -> None:
    try:
        print(message, file=sys.stderr, flush=True)
    except UnicodeEncodeError:
        print(message.encode("ascii", "backslashreplace").decode("ascii"), file=sys.stderr, flush=True)


def emit(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), flush=True)


def now_iso() -> str:
    return datetime.now(CST).isoformat(timespec="seconds")


def state_dir() -> Path:
    override = os.environ.get("WEJOURNEY_WECHAT_STATE", "").strip()
    return Path(override).expanduser().resolve() if override else (PROJECT_ROOT / ".wejourney" / "wechat")


def keys_file() -> Path:
    return state_dir() / "keys.json"


def exports_dir() -> Path:
    return state_dir() / "exports"


def decrypted_dir() -> Path:
    return state_dir() / "decrypted"


def safe_name(value: str) -> str:
    cleaned = SAFE_NAME.sub("_", value).strip("._-")[:160]
    return cleaned or "account"


def archive_path_for(account_id: str) -> Path:
    return exports_dir() / (safe_name(account_id) + ".json")


def _write_private_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=str(path.parent), prefix="." + path.name + ".", suffix=".tmp")
    temporary_path = Path(temporary)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        try:
            os.chmod(temporary_path, 0o600)
        except OSError:
            pass
        os.replace(temporary_path, path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# 账号与数据目录发现


def short_wxid(directory_name: str) -> str:
    """与 Murmur 的账号目录归一化一致：wxid_xxx_abcd → wxid_xxx。"""
    raw = directory_name.strip()
    if raw.lower().startswith("wxid_"):
        match = re.match(r"^(wxid_[^_]+)", raw, flags=re.IGNORECASE)
        return match.group(1) if match else raw
    return _HEX_SUFFIX.sub("", raw) or raw


@dataclass
class Account:
    id: str              # xwechat_files 下的账号目录名（唯一，也是我们存密钥的键）
    wxid: str            # 用于判断消息方向的本人用户名
    cache_root: Path
    db_storage: Path

    @property
    def db_count(self) -> int:
        try:
            return sum(1 for path in self.db_storage.rglob("*.db") if path.is_file())
        except OSError:
            return 0

    @property
    def last_activity(self) -> float:
        latest = 0.0
        try:
            for path in self.db_storage.rglob("*"):
                if not path.is_file():
                    continue
                if path.name.endswith((".db", ".db-wal", ".db-shm")):
                    try:
                        latest = max(latest, path.stat().st_mtime)
                    except OSError:
                        continue
        except OSError:
            pass
        return latest


def _resolve_wechat_root(raw: str | Path) -> Path | None:
    path = Path(raw).expanduser()
    if not path.exists():
        return None
    if path.is_file():
        path = path.parent
    # 允许直接给到账号目录或 db_storage。
    for candidate in (path, *list(path.parents)[:3]):
        if (candidate / "db_storage").is_dir() and candidate.name.lower() not in {"xwechat_files", "db_storage"}:
            return candidate.parent
    if path.name.lower() == "db_storage":
        return path.parent.parent
    nested = path / "xwechat_files"
    if nested.is_dir():
        return nested
    return path


def _windows_documents_directory() -> Path | None:
    """读取 Windows 的“文档”已知文件夹；它可能被重定向到 D 盘或 OneDrive。"""
    if sys.platform != "win32":
        return None
    try:
        import ctypes

        buffer = ctypes.create_unicode_buffer(260)
        # CSIDL_PERSONAL (5): 不受 %USERPROFILE%\\Documents 字面路径影响的真实文档目录。
        if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buffer) == 0 and buffer.value:
            return Path(buffer.value)
    except Exception:
        pass
    return None


def _looks_like_wechat_root(path: Path) -> bool:
    try:
        return path.is_dir() and any(
            child.is_dir() and (child / "db_storage").is_dir()
            for child in path.iterdir()
        )
    except OSError:
        return False


def _wechat_config_roots() -> list[Path]:
    """从微信自己的 config/*.ini 读取用户可能自定义过的保存目录。"""
    appdata = os.environ.get("APPDATA", "").strip()
    if not appdata:
        return []
    config_dirs = [
        Path(appdata) / "Tencent" / "xwechat" / "config",
        Path(appdata) / "Tencent" / "WeChat" / "All Users" / "config",
    ]
    path_pattern = re.compile(r"[A-Za-z]:\\[^\x00\r\n\"<>|]+")
    roots: list[Path] = []
    for directory in config_dirs:
        try:
            files = list(directory.glob("*.ini"))
        except OSError:
            continue
        for file in files:
            try:
                raw = file.read_bytes()[:262144]
            except OSError:
                continue
            texts: list[str] = []
            for encoding in ("utf-8-sig", "utf-16"):
                try:
                    texts.append(raw.decode(encoding))
                except (UnicodeDecodeError, UnicodeError):
                    pass
            for text in texts:
                for match in path_pattern.finditer(text):
                    value = match.group(0).strip().rstrip("\\").strip()
                    if not value or "\ufffd" in value:
                        continue
                    candidate = _resolve_wechat_root(value)
                    if candidate is not None:
                        for possible in (candidate, candidate / "xwechat_files"):
                            if _looks_like_wechat_root(possible):
                                roots.append(possible)
    return roots


def _quick_drive_roots() -> list[Path]:
    """在固定磁盘的浅层查找 xwechat_files，覆盖 D:\\xwechat_files 这类移动后的目录。"""
    if sys.platform != "win32":
        return []
    import ctypes

    roots: list[Path] = []
    ignored_top = {
        "windows", "program files", "program files (x86)", "programdata", "users",
        "$recycle.bin", "system volume information", "recovery", "perflogs", "config.msi",
    }
    try:
        bitmask = ctypes.windll.kernel32.GetLogicalDrives()
    except Exception:
        return roots
    for index in range(26):
        if not bitmask & (1 << index):
            continue
        drive = Path(f"{chr(65 + index)}:\\")
        try:
            if ctypes.windll.kernel32.GetDriveTypeW(str(drive)) != 3:  # DRIVE_FIXED
                continue
        except Exception:
            continue

        def consider(path: Path) -> None:
            try:
                if path.is_dir() and (path.name.lower() == "xwechat_files" or any(
                    (child / "db_storage").is_dir() for child in path.iterdir() if child.is_dir()
                )):
                    roots.append(path)
            except OSError:
                pass

        for candidate in (
            drive / "xwechat_files",
            drive / "Documents" / "xwechat_files",
            drive / "Tencent" / "xwechat_files",
            drive / "WeChat Files" / "xwechat_files",
        ):
            consider(candidate)
        try:
            children = list(drive.iterdir())
        except OSError:
            continue
        for child in children:
            try:
                if not child.is_dir() or child.name.lower() in ignored_top:
                    continue
            except OSError:
                continue
            for candidate in (
                child / "xwechat_files",
                child / "Documents" / "xwechat_files",
                child / "Tencent" / "xwechat_files",
                child / "WeChat Files" / "xwechat_files",
            ):
                consider(candidate)
    return roots


def candidate_data_roots() -> list[Path]:
    explicit: list[str] = []
    for name in ("WEJOURNEY_WECHAT_ROOT", "WEJOURNEY_WECHAT_DATA", "MURMUR_WECHAT_ROOT"):
        if os.environ.get(name, "").strip():
            explicit.extend(part for part in os.environ[name].split(os.pathsep) if part.strip())
    roots: list[Path] = []
    for raw in explicit:
        resolved = _resolve_wechat_root(raw)
        if resolved is not None:
            roots.append(resolved)
    home = Path.home()
    documents_places = [home / "Documents"]
    known_documents = _windows_documents_directory()
    if known_documents is not None:
        documents_places.insert(0, known_documents)
    for documents in documents_places:
        roots.append(documents / "xwechat_files")
    for path in (
        home / "OneDrive" / "Documents" / "xwechat_files",
        home / "OneDrive - Personal" / "Documents" / "xwechat_files",
    ):
        roots.append(path)
    roots.extend(_wechat_config_roots())
    # 只有以上常见位置都不可用时才做浅层盘符扫描，避免每次都遍历磁盘根目录。
    if not any(_looks_like_wechat_root(path) for path in roots):
        roots.extend(_quick_drive_roots())
    unique: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        key = os.path.normcase(str(root))
        if key not in seen and root.is_dir():
            seen.add(key)
            unique.append(root)
    return unique


def discover_accounts() -> list[Account]:
    accounts: list[Account] = []
    seen: set[str] = set()
    for root in candidate_data_roots():
        try:
            children = list(root.iterdir())
        except OSError:
            continue
        for child in children:
            try:
                if not child.is_dir() or child.name.lower() in _IGNORED_ACCOUNTS:
                    continue
                db_storage = child / "db_storage"
                if not db_storage.is_dir():
                    continue
                key = os.path.normcase(str(child.resolve()))
                if key in seen:
                    continue
                seen.add(key)
                accounts.append(Account(child.name, short_wxid(child.name), child, db_storage))
            except OSError:
                continue
    # 最近仍有写入的账号排最前；界面在还没有密钥时默认选它。
    accounts.sort(key=lambda item: item.last_activity, reverse=True)
    return accounts


# ---------------------------------------------------------------------------
# 密钥存储（只在本机 .wejourney/wechat/keys.json；绝不返回给前端）


def load_key_store() -> dict[str, dict[str, Any]]:
    path = keys_file()
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        accounts = raw.get("accounts") if isinstance(raw, dict) else None
        if not isinstance(accounts, dict):
            raise ValueError("missing accounts")
        result: dict[str, dict[str, Any]] = {}
        for key, value in accounts.items():
            if not isinstance(key, str) or not isinstance(value, dict):
                continue
            if isinstance(value.get("key"), str) and KEY_PATTERN.fullmatch(value["key"].lower()):
                result[key] = value
        return result
    except (OSError, ValueError, TypeError):
        log("警告：本机密钥文件无法解析，已忽略旧内容。")
        return {}


def save_account_key(account_id: str, key: str, validated_against: str) -> None:
    accounts = load_key_store()
    accounts[account_id] = {
        "key": key.lower(),
        "savedAt": now_iso(),
        "validatedAgainst": validated_against,
    }
    _write_private_json(keys_file(), {
        "version": 1,
        "note": "敏感文件：这里保存着本机微信数据库密钥，仅用于 wejourney 的本机解密。请勿上传或分享 .wejourney。",
        "accounts": accounts,
    })


def _key_for(account_id: str) -> str | None:
    entry = load_key_store().get(account_id)
    value = entry.get("key") if entry else None
    return value.lower() if isinstance(value, str) and KEY_PATTERN.fullmatch(value.lower()) else None


def _murmur_saved_keys() -> list[str]:
    """读取 Murmur 自己已经保存的账号密钥，只用于本机迁移；不会写回或打印。"""
    path = Path.home() / ".murmur" / "config.json"
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return []
    if not isinstance(raw, dict):
        return []
    found: list[str] = []
    for field in ("decrypt_key", "key"):
        value = raw.get(field)
        if isinstance(value, str):
            normalized = value.strip().lower()
            if KEY_PATTERN.fullmatch(normalized) and normalized not in found:
                found.append(normalized)
    return found


def adopt_murmur_saved_keys() -> list[str]:
    """当 Murmur 已保存过可用密钥时直接迁移，避免新版微信上重复抓取。

    微信数据库密钥在账号内是稳定的；Murmur 保存的密钥只要仍能通过当前库的
    第一页 HMAC，就可以继续解密最新消息。旧版 wx_key.dll 的特征码可能不识别
    新版微信，但不会影响这里已经保存的密钥。
    """
    candidates = _murmur_saved_keys()
    if not candidates:
        return []
    adopted: list[str] = []
    for account in discover_accounts():
        if _key_for(account.id) is not None:
            continue
        for key in candidates:
            relative = verify_key_for_account(account, key, max_candidates=2)
            if relative:
                save_account_key(account.id, key, relative)
                adopted.append(account.id)
                log(f"已复用 Murmur 保存的密钥并通过校验：{account.wxid}")
                break
    return adopted


# ---------------------------------------------------------------------------
# 密钥校验与抓取


def _validation_candidates(account: Account) -> Iterable[Path]:
    preferred = (
        "session/session.db",
        "contact/contact.db",
        "general/general.db",
        "message/message_0.db",
    )
    for relative in preferred:
        path = account.db_storage / relative
        try:
            if path.is_file() and path.stat().st_size >= 4096:
                yield path
        except OSError:
            continue
    for path in sorted(account.db_storage.rglob("*.db")):
        if "_fts" in path.name.lower() or path.name.lower() == "message_resource.db":
            continue
        try:
            if path.is_file() and path.stat().st_size >= 4096:
                yield path
        except OSError:
            continue


def verify_key_for_account(account: Account, key: str, max_candidates: int | None = None) -> str | None:
    """用第一页 HMAC 验证密钥是否属于该账号。成功返回被验证库的相对路径。"""
    try:
        from decrypt import decrypt_db
    except ImportError as exc:  # cryptography 缺失
        raise LocalError("PYTHON_DEPENDENCY_MISSING", "缺少 cryptography。请执行 python -m pip install -r tools/wechat/requirements.txt。") from exc
    if not KEY_PATTERN.fullmatch(key.lower()):
        return None
    with tempfile.TemporaryDirectory(prefix="wejourney-keycheck-") as temporary:
        output = Path(temporary) / "check.db"
        for index, candidate in enumerate(_validation_candidates(account)):
            if max_candidates is not None and index >= max_candidates:
                break
            try:
                decrypt_db(candidate, output, key, pre_derived=False)
            except (ValueError, OSError, OverflowError):
                continue
            finally:
                output.unlink(missing_ok=True)
            return candidate.relative_to(account.db_storage).as_posix()
    return None


def _save_validated_key(key: str, validated: list[tuple[Account, str]]) -> list[str]:
    matched: list[str] = []
    for account, relative in validated:
        save_account_key(account.id, key, relative)
        matched.append(account.id)
        log(f"密钥校验通过并已保存：{account.wxid}")
    return matched


def _capture_from_memory(accounts: list[Account]) -> dict[str, Any] | None:
    """只读提取当前登录微信的 cfg 主密钥；4.2.1.11 的首选、独立实现。"""
    if sys.platform != "win32":
        return None
    try:
        import wxmem
    except ImportError as exc:
        log(f"只读内存提取模块不可用：{exc}")
        return None
    pids = wxmem.find_weixin_pids()
    if not pids:
        log("未检测到正在运行的 Weixin.exe，无法从内存提取密钥。")
        return None
    validated_box: dict[str, Any] = {}

    def validate(candidate: str) -> bool:
        matches: list[tuple[Account, str]] = []
        for account in accounts:
            relative = verify_key_for_account(account, candidate, max_candidates=3)
            if relative:
                matches.append((account, relative))
        if matches:
            validated_box["key"] = candidate.lower()
            validated_box["matches"] = matches
            return True
        return False

    for pid in sorted(set(pids), reverse=True):
        try:
            got = wxmem.extract_master_key(pid, validate=validate)
        except Exception as exc:
            log(f"只读内存提取 PID {pid} 失败：{type(exc).__name__}: {exc}")
            continue
        if not got:
            log(f"PID {pid} 未提取到通过校验的主密钥（微信可能尚未登录，或版本布局已变化）。")
            continue
        key = got[0].lower()
        matches = validated_box.get("matches") if validated_box.get("key") == key else None
        if not matches:
            # 个别实现会先返回未校验候选；这里再走一次严格校验，避免写入错误密钥。
            matches = []
            for account in accounts:
                relative = verify_key_for_account(account, key)
                if relative:
                    matches.append((account, relative))
        if not matches:
            continue
        matched = _save_validated_key(key, matches)
        log("主密钥由 Weixin.exe 的 cfg 对象只读提取，未注入或修改微信进程。")
        return {
            "ok": True,
            "captured": True,
            "source": "memory-cfg",
            "matchedAccounts": matched,
            "accounts": [public_account(account) for account in discover_accounts()],
        }
    return None


def capture(timeout: float = 180) -> dict[str, Any]:
    accounts = discover_accounts()
    if not accounts:
        raise LocalError("NO_WECHAT_ACCOUNTS", "没有找到 xwechat_files 下的微信数据库目录。请确认微信已在这台电脑登录过，或设置 WEJOURNEY_WECHAT_ROOT。")
    if sys.platform != "win32":
        raise LocalError("UNSUPPORTED_PLATFORM", "自动抓取微信密钥目前只支持 Windows。其他平台可继续用 tools/wechat/export.py 离线导出。")

    # 首选：不依赖 Murmur / wx_key.dll，直接从已登录微信进程只读提取。
    memory_result = _capture_from_memory(accounts)
    if memory_result is not None:
        return memory_result

    # 本次没读到新密钥时，已有且已通过校验的密钥仍可继续使用。
    existing = [account.id for account in accounts if _key_for(account.id) is not None]
    if existing:
        log("本次没有从微信内存读到新密钥，继续使用本机已保存且校验通过的密钥。")
        return {
            "ok": True,
            "captured": False,
            "source": "saved",
            "matchedAccounts": existing,
            "accounts": [public_account(account) for account in discover_accounts()],
        }

    # 兼容路径 1：Murmur 曾经保存过且仍有效的密钥。
    adopted = adopt_murmur_saved_keys()
    if adopted:
        return {
            "ok": True,
            "captured": False,
            "source": "murmur-saved",
            "matchedAccounts": adopted,
            "accounts": [public_account(account) for account in discover_accounts()],
        }

    # 兼容路径 2：旧版微信可用 wx_key.dll 在登录事件里截获；4.2.1.11 不应走这里。
    try:
        import wxkey
    except ImportError as exc:
        raise LocalError("WX_KEY_UNAVAILABLE", f"无法加载兼容抓取组件：{exc}") from exc
    try:
        key = wxkey.capture_key(timeout=timeout, status=log)
    except wxkey.WxKeyError as exc:
        message = str(exc)
        if "模式匹配失败" in message or "特征码" in message:
            raise LocalError(
                "WX_KEY_UNSUPPORTED",
                f"{message}。只读内存提取也没有取得可用密钥：请保持微信已登录并打开过聊天，再点一次抓取；若是旧版微信走兼容 Hook，则确认登录步骤。当前 wx_key.dll 不支持这个微信版本。",
            ) from exc
        raise LocalError("WX_KEY_UNAVAILABLE", message) from exc
    except TimeoutError as exc:
        raise LocalError("KEY_CAPTURE_TIMEOUT", str(exc)) from exc
    except OSError as exc:
        raise LocalError("WX_KEY_UNAVAILABLE", f"加载 wx_key.dll 失败：{exc}") from exc

    validated: list[tuple[Account, str]] = []
    for account in accounts:
        relative = verify_key_for_account(account, key)
        if relative:
            validated.append((account, relative))
        else:
            log(f"密钥不属于该账号，已跳过：{account.wxid}")
    if not validated:
        raise LocalError("KEY_VALIDATION_FAILED", "已捕获候选密钥，但没有通过现有微信数据库的页面校验。请确认抓取时登录的是这台电脑上数据库对应的微信账号。")
    matched = _save_validated_key(key, validated)
    log("密钥已保存到本项目的 .wejourney/wechat/keys.json（不会发送到浏览器）。")
    return {
        "ok": True,
        "captured": True,
        "source": "hook",
        "matchedAccounts": matched,
        "accounts": [public_account(account) for account in discover_accounts()],
    }


def public_account(account: Account) -> dict[str, Any]:
    entry = load_key_store().get(account.id)
    archive = archive_path_for(account.id)
    return {
        "id": account.id,
        "wxid": account.wxid,
        "dbCount": account.db_count,
        "hasKey": _key_for(account.id) is not None,
        "updatedAt": entry.get("savedAt") if entry else None,
        "archiveReady": archive.is_file(),
    }


def status() -> dict[str, Any]:
    adopted: list[str] = []
    if sys.platform == "win32":
        try:
            adopted = adopt_murmur_saved_keys()
        except Exception as exc:
            log(f"读取 Murmur 已保存密钥失败：{exc}")
    try:
        import wxkey
        dll, source = wxkey.locate_wx_key_dll()
        pids = wxkey.find_weixin_pids() if sys.platform == "win32" else []
    except Exception as exc:  # 状态检查不应让界面完全打不开
        log(f"status: {exc}")
        dll, source, pids = None, None, []
    return {
        "ok": True,
        "supported": sys.platform == "win32",
        "platform": sys.platform,
        "dll": {"found": bool(dll), "path": str(dll) if dll else None, "source": source},
        "wechat": {"running": bool(pids), "processCount": len(pids)},
        "accounts": [public_account(account) for account in discover_accounts()],
        "murmurKeyAdopted": adopted,
        "searchedRoots": [str(path) for path in candidate_data_roots()],
        "stateDirectory": str(state_dir()),
    }


# ---------------------------------------------------------------------------
# 同步：快照 → 解密 → 导出（复用本目录已有实现）


def _snapshot_databases(source: Path, snapshot: Path) -> tuple[list[str], list[dict[str, str]]]:
    """复制 .db 与 -wal；-shm 不需要，解密只读取主库和 WAL。"""
    copied: list[str] = []
    failed: list[dict[str, str]] = []
    for db in sorted(source.rglob("*.db")):
        if not db.is_file() or "_fts" in db.name.lower():
            continue
        relative = db.relative_to(source)
        target = snapshot / relative
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            failed.append({"src": relative.as_posix(), "error": f"无法创建快照目录：{exc}"})
            continue
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                shutil.copyfile(db, target)
                last_error = None
                break
            except OSError as exc:
                last_error = exc
                time.sleep(0.15 * (attempt + 1))
        if last_error is not None:
            failed.append({"src": relative.as_posix(), "error": f"复制数据库快照失败：{last_error}"})
            continue
        wal = db.with_name(db.name + "-wal")
        try:
            if wal.is_file() and wal.stat().st_size >= 32 + 24 + 4096:
                shutil.copyfile(wal, target.with_name(target.name + "-wal"))
        except OSError as exc:
            # 微信 checkpoint 时 WAL 可能被重命名/删除；主库副本仍可导出历史消息。
            log(f"提示：{relative.as_posix()} 的 WAL 快照失败（{exc}），本次只使用主库。")
        copied.append(relative.as_posix())
    return copied, failed


def _replace_directory(staged: Path, destination: Path) -> None:
    backup: Path | None = None
    if destination.exists():
        backup = destination.with_name(f".{destination.name}.old-{os.getpid()}-{int(time.time() * 1000)}")
        destination.rename(backup)
    moved = False
    last_error: OSError | None = None
    # Windows Defender / 索引器可能刚扫描完新写出的数据库，短暂占用目录句柄。
    for attempt in range(20):
        try:
            staged.rename(destination)
            moved = True
            break
        except OSError as exc:
            last_error = exc
            if getattr(exc, "winerror", None) not in (5, 32, 33):
                break
            time.sleep(min(0.15 * (attempt + 1), 1.2))
    if not moved:
        if backup is not None and backup.exists() and not destination.exists():
            try:
                backup.rename(destination)
            except OSError:
                pass
        if last_error is not None:
            raise last_error
        raise OSError("无法更新明文缓存目录。")
    if backup is not None:
        shutil.rmtree(backup, ignore_errors=True)


def _local_message_inventory(decrypted_root: Path) -> tuple[int, int]:
    """统计已解密消息库里真正的 Msg_* 表数量和行数。

    新登录的设备或没有同步过聊天的账号，message_0.db 里通常只有 TimeStamp
    初始化表。这不是解密或导出失败，不能把它报成“整理聊天记录失败”。
    """
    import sqlite3

    table_count = 0
    row_count = 0
    for database in sorted((decrypted_root / "message").glob("*.db")):
        name = database.name.lower()
        if "_fts" in name or name.startswith("message_resource"):
            continue
        try:
            connection = sqlite3.connect("file:" + database.as_posix() + "?mode=ro", uri=True)
        except sqlite3.Error:
            continue
        try:
            tables = [row[0] for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )]
            for table in tables:
                if not table.lower().startswith("msg_"):
                    continue
                table_count += 1
                try:
                    quoted = '"' + table.replace('"', '""') + '"'
                    row_count += int(connection.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()[0])
                except sqlite3.Error:
                    continue
        finally:
            connection.close()
    return table_count, row_count


def sync(account_id: str | None = None, days: int = 0, out: str | None = None) -> dict[str, Any]:
    if days < 0 or days > 36500:
        raise LocalError("BAD_REQUEST", "days 必须在 0 到 36500 之间。")
    accounts = discover_accounts()
    if not accounts:
        raise LocalError("NO_WECHAT_ACCOUNTS", "没有找到本机微信数据库。请确认微信 4.x 已登录过，或设置 WEJOURNEY_WECHAT_ROOT 指向 xwechat_files。")

    if account_id:
        account = next((item for item in accounts if item.id == account_id or item.wxid.lower() == account_id.lower()), None)
        if account is None:
            raise LocalError("ACCOUNT_NOT_FOUND", "没有找到所选微信账号的数据库目录。")
        key = _key_for(account.id)
        if key is None:
            raise LocalError("KEY_REQUIRED", "这个微信账号还没有保存密钥。请先让微信停在登录页，点击「抓取密钥」，再在微信里完成一次登录。")
    else:
        keyed = [(item, _key_for(item.id)) for item in accounts]
        keyed = [(item, key) for item, key in keyed if key]
        if not keyed:
            raise LocalError("KEY_REQUIRED", "还没有保存任何微信密钥。请先完成一次密钥抓取。")
        if len(keyed) > 1:
            raise LocalError("ACCOUNT_REQUIRED", "本机有多个已保存密钥的微信账号，请指定要读取的账号。")
        account, key = keyed[0]
    assert key is not None

    try:
        from avatars import attach_avatars
        from decrypt import decrypt_directory
        from export import main as export_main, write_archive
    except ImportError as exc:
        raise LocalError("PYTHON_DEPENDENCY_MISSING", f"缺少导出依赖：{exc}。请执行 python -m pip install -r tools/wechat/requirements.txt。") from exc

    state = state_dir()
    work = decrypted_dir() / safe_name(account.id)
    output = Path(out).expanduser().resolve() if out else archive_path_for(account.id)
    # 明文与导出不能写回正在使用的微信源目录。
    for candidate in (work, output):
        try:
            candidate.relative_to(account.db_storage.resolve())
            raise LocalError("BAD_OUTPUT_PATH", "解密输出不能写进微信的加密数据库目录。")
        except ValueError:
            pass

    state.mkdir(parents=True, exist_ok=True)
    decrypted_dir().mkdir(parents=True, exist_ok=True)
    temporary_root = state / ".tmp"
    temporary_root.mkdir(parents=True, exist_ok=True)
    snapshot = Path(tempfile.mkdtemp(prefix=f"{safe_name(account.id)}-snap-", dir=str(temporary_root)))
    staged = Path(tempfile.mkdtemp(prefix=f"{safe_name(account.id)}-dec-", dir=str(temporary_root)))
    started = time.monotonic()
    try:
        log(f"正在复制 {account.wxid} 的数据库快照…")
        copied, snapshot_failures = _snapshot_databases(account.db_storage, snapshot)
        if not copied:
            raise LocalError("SNAPSHOT_FAILED", "没有复制到可解密的数据库。请确认微信正在运行并能读取其数据目录。")
        for failure in snapshot_failures:
            log(f"快照跳过 {failure['src']}: {failure['error']}")

        log(f"正在解密 {len(copied)} 个数据库快照…")
        result = decrypt_directory(snapshot, staged, key, pre_derived=False)
        if result["total"] == 0:
            detail = result["failed"][0]["error"] if result["failed"] else "没有可读取的数据库"
            raise LocalError("DECRYPT_FAILED", f"数据库解密失败：{detail}")
        for failure in result["failed"]:
            log(f"解密跳过 {failure['src']}: {failure['error']}")
        wal_frames = sum(int(item.get("wal_frames", 0)) for item in result["decrypted"])
        log(f"解密成功 {result['total']} 个、跳过 {result['errors']} 个；回放 {wal_frames} 个 WAL 帧。")

        tables_count, rows_count = _local_message_inventory(staged)
        if rows_count == 0:
            raise LocalError(
                "NO_LOCAL_MESSAGES",
                f"密钥和数据库解密都正常（已解开 {result['total']} 个库），但这个账号的电脑微信里还没有聊天消息：本地消息库只有 {tables_count} 个消息表、0 条记录。"
                "请先在电脑微信里登录该账号并打开几个聊天，等待消息同步/加载完成，再点「更新聊天记录」。"
                "如果是刚在一台新电脑登录，还需要先在手机微信里确认聊天记录已同步到电脑。",
            )
        log(f"本地消息表 {tables_count} 个，共 {rows_count} 行；开始整理 wejourney 档案…")
        argv = ["--reuse", "--work", str(staged), "--out", str(output), "--self", account.wxid]
        if days:
            argv.extend(["--days", str(days)])
        with contextlib.redirect_stdout(sys.stderr):
            code = export_main(argv)
        if code != 0 or not output.is_file():
            raise LocalError("EXPORT_FAILED", "明文数据库已解密，但整理聊天记录失败。请查看服务端日志中的「导出失败」信息。")

        with output.open("r", encoding="utf-8") as handle:
            archive = json.load(handle)
        contacts = archive.get("contacts", [])
        messages = archive.get("messages", [])
        if not isinstance(contacts, list) or not isinstance(messages, list):
            raise LocalError("EXPORT_FAILED", "导出的档案结构无效。")
        avatars_attached = attach_avatars(archive, staged)
        if avatars_attached:
            # export.py has already written the archive; rewrite it once with the offline avatars embedded.
            write_archive(output, contacts, messages)
            log(f"已匹配并写入 {avatars_attached} 位联系人的微信头像。")
        else:
            log("提示：本次没有匹配到可用的微信头像，联系人会继续使用文字头像。")

        try:
            _replace_directory(staged, work)
        except OSError as exc:
            # 明文缓存只是下一次的加速目录；聊天已经成功导出、可正常导入。
            log(f"警告：明文缓存目录更新失败（不影响本次导出）：{exc}")
        elapsed = round(time.monotonic() - started, 1)
        log(f"完成：{len(contacts)} 个联系人，{len(messages)} 条消息，用时 {elapsed:g} 秒。")
        return {
            "ok": True,
            "account": account.id,
            "wxid": account.wxid,
            "archiveFile": output.name,
            "contacts": len(contacts),
            "messages": len(messages),
            "avatars": avatars_attached,
            "databases": result["total"],
            "skippedDatabases": result["errors"] + len(snapshot_failures),
            "walFrames": wal_frames,
            "elapsedSeconds": elapsed,
        }
    finally:
        for directory in (snapshot, staged):
            if directory.exists():
                shutil.rmtree(directory, ignore_errors=True)
        try:
            if temporary_root.exists() and not any(temporary_root.iterdir()):
                temporary_root.rmdir()
        except OSError:
            pass


# ---------------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="wejourney 本机微信接入（Windows / 微信 4.x）")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("status", help="检查 DLL、微信进程、账号与已保存密钥")
    capture_parser = commands.add_parser("capture", help="Hook 微信登录并保存密钥")
    capture_parser.add_argument("--timeout", type=float, default=180, help="等待登录的秒数（默认 180）")
    sync_parser = commands.add_parser("sync", help="用已保存密钥解密并导出统一 JSON 档案")
    sync_parser.add_argument("--account", help="账号目录名或 wxid；只有一个已保存密钥的账号时可省略")
    sync_parser.add_argument("--days", type=int, default=0, help="只导出最近 N 天，0 为全部")
    sync_parser.add_argument("--out", help="自定义输出 JSON 路径（默认 .wejourney/wechat/exports/<账号>.json）")
    args = parser.parse_args(argv)

    try:
        if args.command == "status":
            emit(status())
        elif args.command == "capture":
            emit(capture(timeout=max(5.0, min(float(args.timeout), 600.0))))
        elif args.command == "sync":
            emit(sync(account_id=args.account, days=args.days, out=args.out))
        else:  # pragma: no cover - argparse 已限制
            raise LocalError("BAD_REQUEST", "未知命令。")
        return 0
    except LocalError as exc:
        log(exc.message)
        emit({"ok": False, "code": exc.code, "error": exc.message})
        return 1
    except KeyboardInterrupt:
        emit({"ok": False, "code": "CANCELLED", "error": "操作已取消。"})
        return 130
    except Exception as exc:  # 保留可排查信息，但不把可能含密钥的局部变量带到输出里
        import traceback
        traceback.print_exc(file=sys.stderr)
        emit({"ok": False, "code": "INTERNAL_ERROR", "error": f"本机微信操作失败：{type(exc).__name__}: {exc}"})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
