"""selftest.py — 自检：用一份自己加密的数据库验证解密与 WAL 回放。

只验证「本实现与 SQLCipher v4 页格式自洽」：造库 → 按格式加密 → 解密 →
逐字节比对。它不能证明与真实微信数据库兼容（那需要真实样本），但能在
换机器、装完依赖后第一时间告诉你「解密这条链路是不是通的」。

    python tools/wechat/selftest.py
"""

from __future__ import annotations

import hashlib
import hmac
import os
import sqlite3
import struct
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

sys.path.insert(0, str(Path(__file__).resolve().parent))

import decrypt  # noqa: E402
import wal_frames  # noqa: E402

PAGE = decrypt.PAGE_SIZE
RESERVE = decrypt.RESERVE
KEY = bytes.fromhex("00" * 31 + "2a")


def _aes(key: bytes, iv: bytes, data: bytes) -> bytes:
    cipher = Cipher(algorithms.AES(key), modes.CBC(iv))
    enc = cipher.encryptor()
    return enc.update(data) + enc.finalize()


def _encrypt_page(plain: bytes, page_no: int, salt: bytes) -> bytes:
    start = 16 if page_no == 1 else 0
    body = plain[start:PAGE - RESERVE]
    iv = os.urandom(16)
    cipher_text = _aes(KEY, iv, body)
    mac = hmac.new(decrypt._hmac_key_from_aes(KEY, salt), digestmod=hashlib.sha512)
    mac.update(cipher_text)
    mac.update(iv)
    mac.update(page_no.to_bytes(4, "little"))
    return (salt if page_no == 1 else b"") + cipher_text + iv + mac.digest()


def _build(work: Path) -> tuple[Path, Path]:
    db = work / "plain.db"
    conn = sqlite3.connect(db)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA wal_autocheckpoint=0")
    conn.execute("CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)")
    conn.executemany("INSERT INTO t(v) VALUES (?)", [(f"row-{i}-{'x' * 30}",) for i in range(200)])
    conn.commit()
    main = work / "copy.db"
    wal = work / "copy.db-wal"
    main.write_bytes(db.read_bytes())
    wal.write_bytes((work / "plain.db-wal").read_bytes())
    conn.close()
    return main, wal


def main() -> int:
    failures = []
    temporary = TemporaryDirectory(prefix="wejourney-wechat-selftest-")
    work = Path(temporary.name)
    try:
        main_plain, wal = _build(work)
        salt = os.urandom(16)

        enc_db = work / "enc.db"
        data = main_plain.read_bytes()
        enc_db.write_bytes(b"".join(
            _encrypt_page(data[i * PAGE:(i + 1) * PAGE], i + 1, salt)
            for i in range(len(data) // PAGE)
        ))

        # WAL：逐帧重加密并重算校验和
        raw = wal.read_bytes()
        header = wal_frames.wal_header(raw)
        if header is None:
            failures.append("WAL 头解析失败")
        else:
            out = bytearray(raw[:32])
            s0, s1 = header["header_checksum"]
            for fr in wal_frames.scan_frames(raw):
                page = raw[fr.offset + 24: fr.offset + 24 + PAGE]
                enc = _encrypt_page(page, fr.page_no, salt)
                head = raw[fr.offset: fr.offset + 8]
                s0, s1 = wal_frames._checksum(head, s0, s1, header["big_endian"])
                s0, s1 = wal_frames._checksum(enc, s0, s1, header["big_endian"])
                out += head + header["salt"] + struct.pack(">II", s0, s1) + enc
            enc_wal = work / "enc.db-wal"
            enc_wal.write_bytes(bytes(out))

            dec = work / "dec.db"
            info = decrypt.decrypt_db_with_wal(enc_db, dec, KEY, pre_derived=True)
            applied = info["frames"]
            if applied == 0:
                failures.append("WAL 回放 0 帧")

            pages = [data[i * PAGE:(i + 1) * PAGE] for i in range(len(data) // PAGE)]
            for fr in wal_frames.valid_wal_frames(raw, PAGE):
                page = raw[fr.offset + 24: fr.offset + 24 + PAGE]
                while len(pages) < fr.page_no:
                    pages.append(bytes(PAGE))
                pages[fr.page_no - 1] = page
            want = b"".join(p[:PAGE - RESERVE] + b"\x00" * RESERVE for p in pages)
            if dec.read_bytes() != want:
                failures.append("解密结果与期望不一致")

        try:
            decrypt.decrypt_db(enc_db, work / "bad.db", bytes.fromhex("ff" * 32), pre_derived=True)
            failures.append("错误密钥没有被拒绝")
        except ValueError:
            pass
    finally:
        temporary.cleanup()

    if failures:
        print("自检失败：" + "；".join(failures))
        return 1
    print("自检通过：解密与 WAL 回放的实现与 SQLCipher v4 页格式自洽。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
