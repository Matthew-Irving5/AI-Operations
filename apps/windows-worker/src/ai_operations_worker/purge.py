"""Bounded Windows deletion of a verified quarantine object by its locked handle."""
import ctypes
import hashlib
import os
import stat
from ctypes import wintypes
from datetime import UTC, datetime
from pathlib import Path

from .manifest import ActionManifest


def remove_retained(path: Path, manifest: ActionManifest) -> None:
    if os.name != "nt":
        raise ValueError("purge_requires_windows")
    import msvcrt

    api = ctypes.WinDLL("kernel32", use_last_error=True)
    create = api.CreateFileW
    create.restype = wintypes.HANDLE
    create.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                       wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    # GENERIC_READ | DELETE, exclusive, OPEN_EXISTING, OPEN_REPARSE_POINT.
    handle = create(str(path), 0x80010000, 0, None, 3, 0x00200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ValueError("purge_open_failed")
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    except OSError:
        api.CloseHandle(wintypes.HANDLE(handle))
        raise
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        final = ctypes.create_unicode_buffer(32768)
        size = api.GetFinalPathNameByHandleW(wintypes.HANDLE(handle), final, len(final), 0)
        if (not size or size >= len(final) or final.value != "\\\\?\\" + str(path)
                or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or info.st_mtime_ns != manifest.precondition.modified_at_ns
                or hashlib.file_digest(stream, "sha256").hexdigest() != manifest.precondition.sha256):
            raise ValueError("purge_precondition_changed")
        if manifest.expires_at <= datetime.now(UTC):
            raise ValueError("manifest_expired")
        delete = wintypes.BOOL(True)
        if not api.SetFileInformationByHandle(
            wintypes.HANDLE(handle), 4, ctypes.byref(delete), ctypes.sizeof(delete),
        ):
            raise ValueError("purge_disposition_denied")
