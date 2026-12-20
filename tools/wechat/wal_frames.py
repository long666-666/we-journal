"""wal_frames.py — 解析 SQLite WAL 文件，找出「当前世代、已提交」的帧。

为什么需要单独解析：
  SQLite 做 checkpoint 后会把 -wal 从头部重写，换一组新的 salt；文件尾部
  仍然残留上一世代的帧。这些旧帧的页校验和是好的，如果直接拿来回放，
  会把已经落盘的页面又写回旧内容 —— 症状是「导出的聊天记录少了几条」
  或者「消息时间倒退」。

  所以这里按 SQLite 自己的恢复语义来：
    1. 帧的 salt 必须和 WAL 头的 salt 一致；
    2. 逐帧计算累加校验和，校验失败即视为有效前缀结束；
    3. 只保留到最后一个 commit 帧（db_size != 0）为止。
"""

from __future__ import annotations

import struct
from typing import NamedTuple

WAL_HEADER_SIZE = 32
WAL_FRAME_HEADER_SIZE = 24

WAL_MAGIC = 0x377F0682


class WalFrame(NamedTuple):
    offset: int        # 帧头在文件中的绝对偏移
    page_no: int       # 页号，从 1 开始
    db_size: int       # 提交后的数据库页数；0 表示非提交帧


def _checksum(data: bytes, s0: int, s1: int, big_endian: bool) -> tuple[int, int]:
    """SQLite 的 WAL 累加校验和（每 8 字节两个 u32）。"""
    if len(data) % 8:
        raise ValueError("checksum input must be a multiple of 8 bytes")
    fmt = ">II" if big_endian else "<II"
    for i in range(0, len(data), 8):
        x0, x1 = struct.unpack_from(fmt, data, i)
        s0 = (s0 + x0 + s1) & 0xFFFFFFFF
        s1 = (s1 + x1 + s0) & 0xFFFFFFFF
    return s0, s1


def wal_header(wal: bytes) -> dict | None:
    """解析并校验 WAL 头；返回 None 表示这不是一个可用的 WAL。"""
    if len(wal) < WAL_HEADER_SIZE:
        return None
    magic, version, page_size = struct.unpack_from(">III", wal, 0)
    if magic not in (WAL_MAGIC, WAL_MAGIC | 1):
        return None
    if page_size <= 0 or page_size & (page_size - 1):
        return None
    big_endian = bool(magic & 1)
    stored = struct.unpack_from(">II", wal, 24)
    try:
        computed = _checksum(wal[:24], 0, 0, big_endian)
    except ValueError:
        return None
    if computed != stored:
        return None
    return {
        "page_size": page_size,
        "big_endian": big_endian,
        "salt": wal[16:24],
        "checkpoint_seq": version,
        "header_checksum": stored,
    }


def scan_frames(wal: bytes) -> list[WalFrame]:
    """扫描全部校验通过的帧（不截断，含未提交部分）。"""
    header = wal_header(wal)
    if header is None:
        return []
    page_size: int = header["page_size"]
    big_endian: bool = header["big_endian"]
    salt: bytes = header["salt"]
    s0, s1 = header["header_checksum"]
    step = WAL_FRAME_HEADER_SIZE + page_size

    frames: list[WalFrame] = []
    pos = WAL_HEADER_SIZE
    while pos + step <= len(wal):
        page_no, db_size = struct.unpack_from(">II", wal, pos)
        frame_salt = wal[pos + 8:pos + 16]
        frame_sum = struct.unpack_from(">II", wal, pos + 16)
        if frame_salt != salt:
            break
        page = wal[pos + WAL_FRAME_HEADER_SIZE: pos + step]
        try:
            s0, s1 = _checksum(wal[pos:pos + 8], s0, s1, big_endian)
            s0, s1 = _checksum(page, s0, s1, big_endian)
        except ValueError:
            break
        if (s0, s1) != frame_sum:
            break
        frames.append(WalFrame(offset=pos, page_no=page_no, db_size=db_size))
        pos += step
    return frames


def valid_wal_frames(wal: bytes, page_size: int | None = None) -> list[WalFrame]:
    """返回可以安全回放的帧：截止到最后一个 commit 帧。"""
    header = wal_header(wal)
    if header is None:
        return []
    if page_size is not None and header["page_size"] != page_size:
        return []
    frames = scan_frames(wal)
    last_commit = -1
    for index, frame in enumerate(frames):
        if frame.db_size:
            last_commit = index
    if last_commit < 0:
        return []
    return frames[: last_commit + 1]
