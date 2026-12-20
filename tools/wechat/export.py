"""Convert authorized offline WeChat SQLite archives to wejourney import JSON."""

from __future__ import annotations

import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import md5, sha256
from html import unescape
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time

TEXT_COLS = ("StrContent", "message_content", "content", "msg_content", "MessageContent")
TYPE_COLS = ("Type", "local_type", "msg_type", "MsgType")
TIME_COLS = ("CreateTime", "create_time", "msg_time", "timestamp")
SENDER_COLS = ("IsSender", "is_sender", "sender_is_self")
TALKER_COLS = ("StrTalker", "talker", "chat_id", "username")
TALKER_ID_COLS = ("TalkerId", "talker_id", "chat_id_int")
ID_COLS = ("MsgSvrID", "msg_svr_id", "server_id")
LOCAL_ID_COLS = ("localId", "local_id", "MsgLocalID")
REAL_SENDER_COLS = ("real_sender_id", "RealSenderId", "from_id")

TYPE_LABELS = {
    3: "[图片]", 34: "[语音]", 37: "[好友验证]", 42: "[名片]", 43: "[视频]",
    47: "[表情]", 48: "[位置]", 49: "[链接]", 50: "[通话]",
    10000: "[系统消息]", 10002: "[系统消息]",
}
SYSTEM_TYPES = {10000, 10002}
SKIP_USERNAMES = {
    "filehelper", "weixin", "fmessage", "medianote", "floatbottle",
    "qqmail", "tmessage", "qmessage", "officialaccounts",
    "notification_messages", "newsapp", "notifymessage",
}
TITLE_RE = re.compile(r"<title>(.*?)</title>", re.S)
TAG_RE = re.compile(r"<[^>]+>")
CHAT_TABLE = re.compile(r"msg_([0-9a-f]{32})", re.I)
ARCHIVE_ZONE = timezone(timedelta(hours=8))


def log(message: str) -> None:
    try:
        print(message, flush=True)
    except UnicodeEncodeError:
        print(message.encode("ascii", "backslashreplace").decode("ascii"), flush=True)


def connect(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    conn.text_factory = lambda data: data.decode("utf-8", "replace")
    return conn


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def tables(conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    return [name for (name,) in rows if not name.lower().startswith("sqlite_")]


def columns(conn: sqlite3.Connection, table: str) -> dict[str, str]:
    return {row[1].lower(): row[1] for row in conn.execute(f"PRAGMA table_info({quote(table)})")}


def pick(cols: dict[str, str], names: tuple[str, ...]) -> str | None:
    return next((cols[name.lower()] for name in names if name.lower() in cols), None)


def as_int(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return 0


def as_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8")
        except UnicodeDecodeError:
            return ""
    return str(value)


def contact_allowed(username: str) -> bool:
    return bool(username and username not in SKIP_USERNAMES and
                not username.startswith("gh_") and not username.endswith("@openim"))


def contact_entry(username: str, name: str = "") -> dict:
    return {
        "id": username,
        "name": name or username,
        "kind": "group" if username.endswith("@chatroom") else "private",
    }


def load_contacts(paths: list[Path]) -> dict[str, dict]:
    contacts: dict[str, dict] = {}
    for path in paths:
        try:
            with closing(connect(path)) as conn:
                table = next((name for name in tables(conn) if name.lower() == "contact"), None)
                if not table:
                    continue
                cols = columns(conn, table)
                username = pick(cols, ("username", "user_name"))
                if not username:
                    continue
                names = [pick(cols, variants) for variants in (
                    ("remark",), ("nick_name", "nickname"), ("alias",),
                )]
                fields = ", ".join(quote(name) for name in [username, *filter(None, names)])
                for raw, *labels in conn.execute(f"SELECT {fields} FROM {quote(table)}"):
                    user = as_text(raw).strip()
                    if not contact_allowed(user):
                        continue
                    label = next((text for value in labels if (text := as_text(value).strip())), "")
                    if label or user not in contacts:
                        contacts[user] = contact_entry(user, label)
        except sqlite3.Error as error:
            log(f"跳过不可读的联系人库 {path.name}（{error}）")
    return contacts


def load_name2id(conn: sqlite3.Connection, names: list[str]) -> dict[int, str]:
    table = next((name for name in names if name.lower() == "name2id"), None)
    if not table:
        return {}
    username = pick(columns(conn, table), ("user_name", "username"))
    if not username:
        return {}
    rows = conn.execute(f"SELECT rowid, {quote(username)} FROM {quote(table)}")
    return {int(number): as_text(raw).strip() for number, raw in rows}


def render_text(value, type_value: int) -> str:
    text = as_text(value).strip()
    if type_value in SYSTEM_TYPES:
        return f"[系统消息] {text}" if text and not text.startswith("<") else "[系统消息]"
    if type_value not in (0, 1, 49) and type_value in TYPE_LABELS:
        return TYPE_LABELS[type_value]
    if not text:
        return TYPE_LABELS.get(type_value, "")
    if type_value != 49:
        return text
    match = TITLE_RE.search(text)
    if match:
        title = match.group(1).strip()
        if title.startswith("<![CDATA[") and title.endswith("]]>"):
            title = title[9:-3]
        title = unescape(TAG_RE.sub("", title)).strip()
        if title:
            return title
    return TYPE_LABELS[49] if text.startswith("<") else text


def message_timestamp(raw, cutoff: float) -> str | None:
    epoch = as_int(raw)
    if epoch > 10 ** 11:
        epoch //= 1000
    if epoch <= 0 or epoch < cutoff:
        return None
    try:
        return datetime.fromtimestamp(epoch, ARCHIVE_ZONE).isoformat(timespec="seconds")
    except (ValueError, OverflowError, OSError):
        return None


def message_id(row, local_namespace: str) -> str | None:
    server_id = as_int(row.get("server_id"))
    if server_id:
        return f"wx{server_id % (1 << 64)}"
    local_id = as_int(row.get("local_id"))
    return f"wx-local-{local_namespace}-{local_id}" if local_id > 0 else None


def iter_messages(conn: sqlite3.Connection, contacts: dict[str, dict], source: str,
                  *, keep_system: bool, cutoff: float, owner: str) -> list[dict]:
    rows = []
    names = tables(conn)
    name2id = load_name2id(conn, names)
    owner_recorded = owner in name2id.values()
    hashed_contacts = {
        md5(username.encode("utf-8"), usedforsecurity=False).hexdigest(): username
        for username in contacts.keys() | set(name2id.values()) if contact_allowed(username)
    }
    for table in names:
        cols = columns(conn, table)
        fields = {alias: pick(cols, accepted) for alias, accepted in (
            ("content", TEXT_COLS), ("kind", TYPE_COLS), ("stamp", TIME_COLS),
            ("is_self", SENDER_COLS), ("talker", TALKER_COLS), ("talker_id", TALKER_ID_COLS),
            ("server_id", ID_COLS), ("local_id", LOCAL_ID_COLS), ("actor", REAL_SENDER_COLS),
        )}
        hashed = CHAT_TABLE.fullmatch(table)
        table_talker = hashed_contacts.get(hashed.group(1).lower(), "") if hashed else ""
        if not fields["content"] or not fields["stamp"] or not (fields["server_id"] or fields["local_id"]):
            continue
        if not (table_talker or fields["talker"] or fields["talker_id"]):
            continue
        if not (fields["is_self"] or fields["actor"]):
            continue
        namespace = sha256(f"{source}\0{table.lower()}".encode("utf-8")).hexdigest()[:20]
        selected = [(alias, name) for alias, name in fields.items() if name]
        sql = "SELECT " + ", ".join(quote(name) for _, name in selected) + " FROM " + quote(table)
        unknown_senders = 0
        for values in conn.execute(sql):
            record = dict(zip((alias for alias, _ in selected), values))
            at = message_timestamp(record["stamp"], cutoff)
            kind = as_int(record.get("kind")) & 0xffffffff
            if not at or (kind in SYSTEM_TYPES and not keep_system):
                continue
            talker = as_text(record.get("talker")).strip() or name2id.get(as_int(record.get("talker_id")), "") or table_talker
            number = message_id(record, namespace)
            if not number or not contact_allowed(talker):
                continue
            text = render_text(record["content"], kind)
            if not text:
                continue
            actor = name2id.get(as_int(record.get("actor")), "")
            explicit_sender = as_text(record.get("is_self")).strip()
            if explicit_sender in ("0", "1"):
                is_self = explicit_sender == "1"
            elif not actor:
                unknown_senders += 1
                continue
            elif not owner:
                raise ValueError("消息表用发件人编号区分方向。请用 --self 填写自己的微信用户名。")
            elif not owner_recorded:
                raise ValueError("该消息库的发件人映射里没有 --self 指定的用户名。请核对后重试。")
            else:
                is_self = actor == owner
            contact = contacts.setdefault(talker, contact_entry(talker))
            message = {"id": number, "contactId": talker, "at": at, "sender": "self" if is_self else "other", "text": text}
            if actor and contact["kind"] == "group":
                prefix = actor + ":\n"
                if message["text"].startswith(prefix) and message["text"][len(prefix):].strip():
                    message["text"] = message["text"][len(prefix):]
                if not is_self:
                    message["senderName"] = contacts.get(actor, {}).get("name", actor)
            rows.append(message)
        if unknown_senders:
            log(f"{table} 有 {unknown_senders} 条消息无法确认发言方向，已略过。")
    return rows


def probe(paths: list[Path], root: Path) -> None:
    for path in paths:
        log(f"\n{path.relative_to(root).as_posix()}  {path.stat().st_size / 1024:.0f} KB")
        try:
            with closing(connect(path)) as conn:
                for table in tables(conn):
                    names = ", ".join(columns(conn, table).values())
                    count = conn.execute(f"SELECT COUNT(*) FROM {quote(table)}").fetchone()[0]
                    log(f"  - {table}  rows={count}\n      {names}")
        except sqlite3.Error as error:
            log(f"  结构探测失败：{error}")


def write_archive(out: Path, contacts: list[dict], messages: list[dict]) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=out.parent, prefix=".wechat-export-", suffix=".tmp",
                                         mode="w", encoding="utf-8", delete=False) as output:
            temporary = Path(output.name)
            json.dump({"contacts": contacts, "messages": messages}, output, ensure_ascii=False, separators=(",", ":"))
        os.replace(temporary, out)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def resolved(text: str) -> Path:
    return Path(text).expanduser().resolve()


def source_paths(args) -> tuple[Path, list[Path]]:
    work = resolved(args.work)
    if args.reuse:
        if args.src or args.key or args.key_file or args.pre_derived:
            raise ValueError("--reuse 直接读取 --work 指定的明文数据库目录。")
        if not work.is_dir():
            raise ValueError("找不到 --work 指定的明文数据库目录。")
        return work, sorted(path for path in work.rglob("*.db") if path.is_file() and path.resolve().is_relative_to(work))
    if not args.src:
        raise ValueError("请提供 --src 路径，或用 --reuse --work 读取明文数据库。")
    account = resolved(args.src)
    src = (account / "db_storage").resolve() if (account / "db_storage").is_dir() else account
    out = resolved(args.out)
    if not src.is_dir():
        raise ValueError("找不到 --src 指定的数据库目录。")
    if work.is_relative_to(account) or account.is_relative_to(work) or work.is_relative_to(src) or src.is_relative_to(work):
        raise ValueError("请为 --work 指定一个与微信源目录独立的路径。")
    if not args.probe and (out.is_relative_to(account) or out.is_relative_to(src)):
        raise ValueError("请将 --out 设在微信源目录之外。")
    key = args.key or (resolved(args.key_file).read_text(encoding="utf-8").strip() if args.key_file else "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", key):
        raise ValueError("请通过 --key 或 --key-file 提供已有的 64 位十六进制数据库密钥。")
    try:
        from decrypt import decrypt_directory
    except ImportError as error:
        raise ValueError("请先安装 tools/wechat/requirements.txt 中的依赖。") from error
    result = decrypt_directory(src, work, key, pre_derived=args.pre_derived)
    log(f"解密成功 {result['total']} 个库，失败 {result['errors']} 个。")
    for failure in result["failed"][:10]:
        log(f"  {failure['src']}：{failure['error']}")
    paths = [work / item["dst"] for item in result["decrypted"]]
    frames = sum(item["wal_frames"] for item in result["decrypted"])
    if frames:
        log(f"回放了 {frames} 个已提交的 WAL 帧。")
    return work, [path for path in paths if path.is_file() and path.resolve().is_relative_to(work)]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="离线 SQLite 数据库 → wejourney 导入 JSON")
    parser.add_argument("--src", help="微信 db_storage 目录或其上一层目录")
    keys = parser.add_mutually_exclusive_group()
    keys.add_argument("--key", help="已有的 64 位十六进制数据库密钥")
    keys.add_argument("--key-file", help="从本地文件读取已有的数据库密钥")
    parser.add_argument("--pre-derived", action="store_true", help="供应的密钥已派生为 32 字节 AES 密钥")
    parser.add_argument("--work", default=".wejourney/wechat/decrypted", help="明文数据库工作目录")
    parser.add_argument("--out", default=".wejourney/wechat/wejourney-import.json", help="输出 JSON 路径")
    parser.add_argument("--reuse", action="store_true", help="直接读取 --work 下的明文数据库")
    parser.add_argument("--probe", action="store_true", help="打印表结构和数量后退出")
    parser.add_argument("--keep-system", action="store_true", help="保留系统消息")
    parser.add_argument("--days", type=int, default=0, help="只导出最近 N 天（0 为全部）")
    parser.add_argument("--self", dest="owner", default="", help="本人的微信用户名，用于需要推断发言方向的库")
    args = parser.parse_args(argv)
    if args.days < 0:
        parser.error("--days 必须为非负整数")
    owner = args.owner.strip()

    try:
        out = resolved(args.out)
        if not args.probe and out.is_relative_to(resolved(args.work)):
            raise ValueError("请将 --out 设在明文数据库工作目录之外。")
        if not args.probe and args.key_file and out == resolved(args.key_file):
            raise ValueError("导出 JSON 路径不能覆盖密钥文件。")
        work, paths = source_paths(args)
        if not paths:
            raise ValueError("没有可读取的数据库。请检查所选目录及密钥。")
        if args.probe:
            probe(paths, work)
            return 0

        contacts = load_contacts(paths)
        cutoff = int(time.time()) - args.days * 86400 if args.days else 0
        unique = {}
        for path in paths:
            try:
                source = path.relative_to(work).as_posix()
                with closing(connect(path)) as conn:
                    messages = iter_messages(conn, contacts, source, keep_system=args.keep_system, cutoff=cutoff, owner=owner)
            except sqlite3.Error as error:
                log(f"跳过不可读的数据库 {path.name}（{error}）")
                continue
            for message in messages:
                previous = unique.setdefault(message["id"], message)
                if previous == message:
                    continue
                old_actor = previous.get("senderName")
                new_actor = message.get("senderName")
                if ((old_actor and new_actor and old_actor != new_actor) or
                        any(previous[field] != message[field] for field in ("contactId", "sender", "at", "text"))):
                    raise ValueError("发现重复消息编号对应不同内容。已停止导出，请核对数据库来源。")
                if new_actor:
                    unique[message["id"]] = message
        if not unique:
            raise ValueError("没有解析出消息。可用 --probe 查看表结构，并核对导出时间范围。")

        messages = sorted(unique.values(), key=lambda message: message["at"])
        used = {message["contactId"] for message in messages}
        write_archive(out, [contacts[name] for name in sorted(used)], messages)
        log(f"已导出 {len(messages)} 条消息和 {len(used)} 个联系人：{out}")
        return 0
    except (OSError, ValueError, sqlite3.Error) as error:
        log(f"导出失败：{error}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
