"""Export WeChat contact avatars from the decrypted head_image database.

WeChat 4.x caches friend/group avatars in ``head_image/head_image.db`` with
``(username, md5, image_buffer, update_time)``. The archive importer expects an
optional ``avatar`` data URI on each contact; embedding the original small
JPEG/PNG/GIF/WebP keeps avatars available offline without exposing cache paths.
"""

from __future__ import annotations

import base64
import sqlite3
from pathlib import Path
from typing import Any

# parseContact in the browser accepts data URIs up to 1,400,000 characters.
# Base64 expands by 4/3, so keep raw avatars comfortably below that ceiling.
MAX_AVATAR_BYTES = 1_000_000


def image_mime(data: bytes) -> str | None:
    """Return a supported image MIME type from magic bytes, never from a file name."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def load_avatar_data_uris(decrypted_root: Path) -> dict[str, str]:
    """Read newest valid avatar per username from an already-decrypted snapshot."""
    database = decrypted_root / "head_image" / "head_image.db"
    if not database.is_file():
        return {}
    avatars: dict[str, str] = {}
    try:
        connection = sqlite3.connect("file:" + database.as_posix() + "?mode=ro", uri=True)
    except sqlite3.Error:
        return {}
    try:
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "head_image" not in tables:
            return {}
        rows = connection.execute(
            "SELECT username, image_buffer, update_time FROM head_image ORDER BY update_time DESC"
        )
        for username, payload, _updated in rows:
            if not isinstance(username, str) or not username or username in avatars:
                continue
            if not isinstance(payload, (bytes, bytearray, memoryview)):
                continue
            raw = bytes(payload)
            if not raw or len(raw) > MAX_AVATAR_BYTES:
                continue
            mime = image_mime(raw)
            if not mime:
                continue
            avatars[username] = f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")
    except sqlite3.Error:
        return avatars
    finally:
        connection.close()
    return avatars


def attach_avatars(archive: dict[str, Any], decrypted_root: Path) -> int:
    """Attach cached avatars to matching archive contacts. Returns the number attached."""
    contacts = archive.get("contacts")
    if not isinstance(contacts, list):
        return 0
    avatars = load_avatar_data_uris(decrypted_root)
    if not avatars:
        return 0
    attached = 0
    for contact in contacts:
        if not isinstance(contact, dict):
            continue
        identifier = contact.get("id")
        if not isinstance(identifier, str):
            continue
        avatar = avatars.get(identifier)
        if avatar:
            contact["avatar"] = avatar
            attached += 1
    return attached
