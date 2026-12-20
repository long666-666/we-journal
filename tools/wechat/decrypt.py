"""decrypt.py — 纯 Python 解密微信 4.x（WCDB / SQLCipher v4）数据库。

来源：decrypt_py.py（社区版，作为 go_decrypt.dll 的跨平台替代），在整合进
wejourney 时补了三处会真出问题的地方：

  1. 页加密参数本身是对的，未改动；
  2. WAL 回放原本用 seek 直接写，遇到「页号超出主库当前页数」时会越过
     文件末尾写入，中间留下零页 —— SQLite 读到就是
     "database disk image is malformed"。这里改成顺序追加并检测空洞；
  3. 目录解密原本把所有 .db 平铺到目标目录，不同子目录下同名文件会互相
     覆盖。这里改成保留相对路径。

SQLCipher v4 参数（微信 4.x 使用）：
  - 页大小 4096；文件前 16 字节为 salt（明文保留）
  - 主密钥：PBKDF2-HMAC-SHA512(口令, salt, 256000, 32)
  - HMAC 密钥：PBKDF2-HMAC-SHA512(aes_key, salt ^ 0x3a, 2, 32)
  - 加密：AES-256-CBC，逐页随机 IV
  - 校验：HMAC-SHA512(密文体 ‖ IV ‖ 页号小端 4 字节)
  - 每页尾部保留 16 字节 IV + 64 字节 HMAC = 80 字节

用法：
  python decrypt.py --key <64位hex> --src <db文件或目录> --dst <输出>
  加 --pre-derived 表示提供的密钥已经是派生后的 AES 密钥。
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from typing import Iterable

try:
    from cryptography.hazmat.backends import default_backend
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
except ImportError as exc:  # pragma: no cover - 依赖缺失时给出人话提示
    raise SystemExit(
        "缺少依赖 cryptography。安装：python -m pip install -r tools/wechat/requirements.txt"
    ) from exc

from wal_frames import valid_wal_frames

PAGE_SIZE = 4096
SALT_SIZE = 16
KEY_SIZE = 32
AES_BLOCK = 16
HMAC_HASH_SIZE = 64        # SHA-512
RESERVE = 80               # IV(16) + HMAC(64)
KEY_ITER = 256000          # SQLCipher v4 默认
HMAC_KEY_ITER = 2

SQLITE_HEADER = b"SQLite format 3\x00"

WAL_HEADER_SIZE = 32
WAL_FRAME_HEADER_SIZE = 24


def _check_output_copy(source: Path, destination: Path) -> None:
    source = source.resolve()
    protected = {source, *(source.with_name(source.name + suffix).resolve() for suffix in ("-wal", "-shm"))}
    if destination.resolve() in protected:
        raise ValueError("输出路径必须与输入数据库及其 WAL、SHM 文件分开。")


def _normalize_key(key_hex: str | bytes) -> bytes:
    if isinstance(key_hex, bytes):
        raw = key_hex
        if len(raw) == KEY_SIZE:
            return raw
        try:
            key_hex = raw.decode("ascii")
        except UnicodeDecodeError as exc:
            raise ValueError("key 既不是 32 字节裸密钥，也不是十六进制字符串") from exc
    text = key_hex.strip().lower()
    if text.startswith("0x"):
        text = text[2:]
    if len(text) != 64:
        raise ValueError(f"key 应为 64 位十六进制，当前 {len(text)} 位")
    try:
        decoded = bytes.fromhex(text)
    except ValueError as exc:
        raise ValueError("key 不是合法的 64 位十六进制字符串。") from exc
    if len(decoded) != KEY_SIZE:
        raise ValueError("key 不是合法的 64 位十六进制字符串。")
    return decoded


def _derive_keys(key_bytes: bytes, salt: bytes) -> tuple[bytes, bytes]:
    """口令模式：PBKDF2 出口令对应的 AES key，再派生 HMAC key。"""
    aes_key = hashlib.pbkdf2_hmac("sha512", key_bytes, salt, KEY_ITER, KEY_SIZE)
    mac_salt = bytes(b ^ 0x3A for b in salt)
    hmac_key = hashlib.pbkdf2_hmac("sha512", aes_key, mac_salt, HMAC_KEY_ITER, KEY_SIZE)
    return aes_key, hmac_key


def _hmac_key_from_aes(aes_key: bytes, salt: bytes) -> bytes:
    """裸密钥模式：aes_key 已经是 AES key，只派生 HMAC key。"""
    mac_salt = bytes(b ^ 0x3A for b in salt)
    return hashlib.pbkdf2_hmac("sha512", aes_key, mac_salt, HMAC_KEY_ITER, KEY_SIZE)


def _aes_page(aes_key: bytes, iv: bytes, body: bytes, *, encrypt: bool) -> bytes:
    cipher = Cipher(algorithms.AES(aes_key), modes.CBC(iv), backend=default_backend())
    op = cipher.encryptor() if encrypt else cipher.decryptor()
    return op.update(body) + op.finalize()


def decrypt_db(
    src_path: Path,
    dst_path: Path,
    key_hex: str | bytes,
    *,
    pre_derived: bool = False,
    page_size: int = PAGE_SIZE,
) -> None:
    """解密单个 .db。密钥不对会在第 1 页抛 ValueError。"""
    _check_output_copy(src_path, dst_path)
    key_bytes = _normalize_key(key_hex)
    if page_size != PAGE_SIZE:
        raise ValueError(f"目前只支持 4096 字节页，收到 {page_size}")

    src_size = src_path.stat().st_size
    if src_size < PAGE_SIZE:
        raise ValueError(f"{src_path} 太小，不像是 SQLCipher 数据库")
    if src_size % PAGE_SIZE:
        raise ValueError(f"{src_path} 大小 {src_size} 不是 {PAGE_SIZE} 的整数倍")

    with src_path.open("rb") as src_f:
        salt = src_f.read(SALT_SIZE)
    if len(salt) != SALT_SIZE:
        raise ValueError(f"{src_path} 读不到 salt")

    if pre_derived:
        aes_key = key_bytes
        hmac_key = _hmac_key_from_aes(aes_key, salt)
    else:
        aes_key, hmac_key = _derive_keys(key_bytes, salt)

    n_pages = src_size // PAGE_SIZE
    body_end = PAGE_SIZE - RESERVE

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = None
    try:
        with src_path.open("rb") as src_f, NamedTemporaryFile("wb", dir=dst_path.parent, delete=False) as dst_f:
            tmp_path = Path(dst_f.name)
            for page_idx in range(n_pages):
                page = src_f.read(PAGE_SIZE)
                if len(page) != PAGE_SIZE:
                    raise ValueError(f"{src_path} 在第 {page_idx + 1} 页意外结束")

                body_start = SALT_SIZE if page_idx == 0 else 0
                body = page[body_start:body_end]
                iv = page[body_end:body_end + AES_BLOCK]
                stored_hmac = page[body_end + AES_BLOCK:body_end + AES_BLOCK + HMAC_HASH_SIZE]

                mac = hmac.new(hmac_key, digestmod=hashlib.sha512)
                mac.update(body)
                mac.update(iv)
                mac.update((page_idx + 1).to_bytes(4, "little"))
                if not hmac.compare_digest(mac.digest(), stored_hmac):
                    raise ValueError(
                        f"{src_path.name} 第 {page_idx + 1} 页 HMAC 不匹配："
                        f"密钥不对，或文件损坏"
                    )

                plain = _aes_page(aes_key, iv, body, encrypt=False)
                if page_idx == 0:
                    dst_f.write(SQLITE_HEADER)
                dst_f.write(plain)
                dst_f.write(b"\x00" * RESERVE)
        tmp_path.replace(dst_path)
    except Exception:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def decrypt_wal(
    src_db: Path,
    src_wal: Path,
    dst_db: Path,
    key_hex: str | bytes,
    *,
    pre_derived: bool = False,
    stats: dict | None = None,
) -> int:
    """把 -wal 里已提交的帧回放进已经解密好的 dst_db，返回应用的帧数。

    stats 传入 dict 时会填入 reason（没有 WAL / 密钥不对 / 帧有空洞 等），
    避免「返回 0」这种无法排障的沉默失败。
    """
    def note(reason: str, applied: int = 0) -> int:
        if stats is not None:
            stats["reason"] = reason
        return applied

    if not src_wal.exists() or src_wal.stat().st_size < WAL_HEADER_SIZE + WAL_FRAME_HEADER_SIZE + PAGE_SIZE:
        return note("没有可用的 WAL 文件")
    if not dst_db.exists():
        return note("目标库不存在，先解密主库")
    if not src_db.exists():
        return note("源库不存在，无法取 salt")

    key_bytes = _normalize_key(key_hex)
    with src_db.open("rb") as f:
        salt = f.read(SALT_SIZE)
    if len(salt) != SALT_SIZE:
        return note("读不到 salt")

    if pre_derived:
        aes_key = key_bytes
        hmac_key = _hmac_key_from_aes(aes_key, salt)
    else:
        aes_key, hmac_key = _derive_keys(key_bytes, salt)

    dst_size = dst_db.stat().st_size
    if dst_size % PAGE_SIZE:
        return note("目标库大小异常")
    committed_pages = dst_size // PAGE_SIZE

    wal = src_wal.read_bytes()
    frames = valid_wal_frames(wal, PAGE_SIZE)
    if not frames:
        return note("WAL 中没有已提交的有效帧")

    frame_total = WAL_FRAME_HEADER_SIZE + PAGE_SIZE
    body_end = PAGE_SIZE - RESERVE
    applied = 0
    pending: dict[int, bytes] = {}
    transaction_frames = 0
    with dst_db.open("r+b") as df:
        for fr in frames:
            page_data = wal[fr.offset + WAL_FRAME_HEADER_SIZE: fr.offset + frame_total]
            if fr.page_no <= 0 or len(page_data) != PAGE_SIZE:
                raise ValueError("WAL 中存在无效的页。")

            body_start = SALT_SIZE if fr.page_no == 1 else 0
            body = page_data[body_start:body_end]
            iv = page_data[body_end:body_end + AES_BLOCK]
            stored_hmac = page_data[body_end + AES_BLOCK:body_end + AES_BLOCK + HMAC_HASH_SIZE]

            mac = hmac.new(hmac_key, digestmod=hashlib.sha512)
            mac.update(body)
            mac.update(iv)
            mac.update(fr.page_no.to_bytes(4, "little"))
            if not hmac.compare_digest(mac.digest(), stored_hmac):
                raise ValueError(f"WAL 第 {fr.page_no} 页 HMAC 不匹配。")

            plain = _aes_page(aes_key, iv, body, encrypt=False)
            pending[fr.page_no] = (SQLITE_HEADER if fr.page_no == 1 else b"") + plain + bytes(RESERVE)
            transaction_frames += 1
            if not fr.db_size:
                continue

            # New pages may arrive out of order within a transaction.
            new_pages = sum(committed_pages < page_no <= fr.db_size for page_no in pending)
            if new_pages != max(0, fr.db_size - committed_pages):
                raise ValueError("WAL 事务缺少新增页面，无法生成可靠的数据库副本。")
            for page_no, page in sorted(pending.items()):
                if page_no <= fr.db_size:
                    df.seek((page_no - 1) * PAGE_SIZE)
                    df.write(page)
            df.truncate(fr.db_size * PAGE_SIZE)
            applied += transaction_frames
            committed_pages = fr.db_size
            pending.clear()
            transaction_frames = 0

    if stats is not None:
        stats["reason"] = f"回放 {applied} 帧"
    return applied


def decrypt_db_with_wal(
    src_db: Path,
    dst_db: Path,
    key_hex: str | bytes,
    *,
    pre_derived: bool = False,
) -> dict:
    """解密主库并顺带回放同名 -wal；返回统计信息。"""
    _check_output_copy(src_db, dst_db)
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    info = {"db": str(src_db), "frames": 0, "reason": ""}
    wal = src_db.with_name(src_db.name + "-wal")
    with TemporaryDirectory(dir=dst_db.parent) as temporary:
        staged = Path(temporary) / "decoded.db"
        decrypt_db(src_db, staged, key_hex, pre_derived=pre_derived)
        if wal.exists():
            stats: dict = {}
            info["frames"] = decrypt_wal(src_db, wal, staged, key_hex,
                                         pre_derived=pre_derived, stats=stats)
            info["reason"] = stats.get("reason", "")
        staged.replace(dst_db)
    return info


def _iter_db_files(root: Path, pattern: str = "*.db") -> Iterable[Path]:
    for path in sorted(root.rglob(pattern)):
        if "_fts" in path.name or path.suffix in (".db-wal", ".db-shm"):
            continue
        if path.name.endswith(("-wal", "-shm")):
            continue
        yield path


def decrypt_directory(
    src_root: Path,
    dst_root: Path,
    key_hex: str | bytes,
    db_glob: str = "*.db",
    *,
    pre_derived: bool = False,
) -> dict:
    """解密目录下所有 .db，保留相对路径（不同子目录同名文件不会互相覆盖）。"""
    src_root = src_root.resolve()
    dst_root = dst_root.resolve()
    if src_root == dst_root or src_root in dst_root.parents or dst_root in src_root.parents:
        raise ValueError("解密输出目录必须和源目录分开。")
    key = _normalize_key(key_hex)
    decrypted: list[dict] = []
    failed: list[dict] = []
    for src in _iter_db_files(src_root, db_glob):
        rel = src.relative_to(src_root)
        dst = dst_root / rel
        try:
            if not dst.resolve().is_relative_to(dst_root):
                raise ValueError("解密输出链接指向工作目录之外。")
            info = decrypt_db_with_wal(src, dst, key, pre_derived=pre_derived)
            decrypted.append({"src": str(rel).replace("\\", "/"),
                              "dst": str(dst.relative_to(dst_root)).replace("\\", "/"),
                              "size": dst.stat().st_size,
                              "wal_frames": info["frames"]})
        except Exception as exc:  # 单个库失败不影响其他库
            failed.append({"src": str(rel).replace("\\", "/"), "error": str(exc)})
    return {
        "decrypted": decrypted,
        "failed": failed,
        "total": len(decrypted),
        "errors": len(failed),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="解密微信 4.x SQLCipher 数据库")
    parser.add_argument("--key", required=True, help="64 位十六进制密钥")
    parser.add_argument("--src", required=True, help="加密的 .db 文件或目录")
    parser.add_argument("--dst", required=True, help="输出文件或目录")
    parser.add_argument("--pre-derived", action="store_true",
                        help="使用已派生的 AES 密钥")
    args = parser.parse_args(argv)

    src, dst = Path(args.src), Path(args.dst)
    if src.is_dir():
        result = decrypt_directory(src, dst, args.key, pre_derived=args.pre_derived)
        print(f"[wechat] 成功 {result['total']} 个，失败 {result['errors']} 个")
        for item in result["failed"]:
            print(f"  失败 {item['src']}: {item['error']}")
        return 0 if result["errors"] == 0 else 1

    info = decrypt_db_with_wal(src, dst, args.key, pre_derived=args.pre_derived)
    wal_note = f"，回放 {info['frames']} 个 WAL 帧" if info["frames"] else ""
    print(f"[wechat] OK: {src} -> {dst}{wal_note}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
