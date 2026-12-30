"""Read bounded metadata for audio and 3D assets. Never fetch dependencies or execute a model."""

from __future__ import annotations

import json
import re
import struct
from pathlib import Path

from .paths import MAX_FILE, MIB, Problem, require

MIME = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".glb": "model/gltf-binary", ".fbx": "model/fbx"}
FBX = b"Kaydara FBX Binary  \x00\x1a\x00"


def wave(data: bytes):
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError
    end = 8 + int.from_bytes(data[4:8], "little")
    if end > len(data):
        raise ValueError
    pos = 12
    rate = channels = align = size = 0
    while pos + 8 <= end:
        kind, length = struct.unpack_from("<4sI", data, pos)
        pos += 8
        if pos + length > end:
            raise ValueError
        if kind == b"fmt ":
            if length < 16:
                raise ValueError
            encoding, channels, rate, speed, align, bits = struct.unpack_from("<HHIIHH", data, pos)
            if encoding == 65534 and length >= 40:  # WAVE_FORMAT_EXTENSIBLE
                encoding = struct.unpack_from("<H", data, pos + 24)[0]
            if (
                (encoding == 1 and bits not in (8, 16, 24, 32))
                or (encoding == 3 and bits not in (32, 64))
                or encoding not in (1, 3)
                or not (1 <= channels <= 32 and 1000 <= rate <= 768000)
                or align != channels * bits // 8
                or speed != align * rate
            ):
                raise ValueError
        elif kind == b"data":
            size += length
        pos += length + length % 2
    if not align or size < align or size % align:
        raise ValueError
    return dict(sample_rate=rate, channels=channels, duration_ms=round(size * 1000 / (align * rate)))


def mp3(data: bytes):
    pos = 0
    # ID3v2 uses four 7-bit size fields. Do not look for sync words in artwork.
    while data[pos : pos + 3] == b"ID3":
        header = data[pos : pos + 10]
        if len(header) < 10 or header[3] not in (2, 3, 4) or max(header[6:]) >= 128:
            raise ValueError
        pos += 10 + sum(n << (7 * (3 - i)) for i, n in enumerate(header[6:]))
        if header[3] == 4 and header[5] & 16:
            pos += 10
    end = len(data)
    if data[-128:-125] == b"TAG":
        end -= 128
    if data[end - 32 : end - 24] == b"APETAGEX":
        size = int.from_bytes(data[end - 20 : end - 16], "little")
        if not 32 <= size <= end - pos:
            raise ValueError
        end -= size
        if data[end - 32 : end - 24] == b"APETAGEX":
            end -= 32
    # Layer III, variable or constant rate. Reject reserved versions and truncated frames.
    v1 = (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320)
    v2 = (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)
    samples = rate = frames = channels = 0
    while pos + 4 <= end:
        if data[pos] == 0 and not data[pos:end].strip(b"\0"):
            pos = end
            break
        a, b, c, d = data[pos : pos + 4]
        version, index, mode = b >> 3 & 3, c >> 4, c >> 2 & 3
        if a != 255 or b & 0xE6 != 0xE2 or version == 1 or index in (0, 15) or mode == 3:
            raise ValueError
        hz = (44100, 48000, 32000)[mode] // (1 if version == 3 else 2 if version == 2 else 4)
        if rate and rate != hz:
            raise ValueError
        rate = hz
        channels = max(channels, 1 if d >> 6 == 3 else 2)
        step = 1152 if version == 3 else 576
        kbps = (v1 if version == 3 else v2)[index]
        pos += step * 125 * kbps // rate + ((c >> 1) & 1)
        samples += step
        frames += 1
    if frames < 2 or pos > end or data[pos:end].strip(b"\0"):
        raise ValueError
    return dict(sample_rate=rate, channels=channels, duration_ms=round(samples * 1000 / rate))


def glb(data: bytes):
    magic, version, total, length, kind = struct.unpack_from("<4sIII4s", data)
    if (
        magic != b"glTF"
        or version != 2
        or total != len(data)
        or kind != b"JSON"
        or length % 4
        or length > 16 * MIB
    ):
        raise ValueError
    doc = json.loads(data[20 : 20 + length].decode("utf-8"))
    if not isinstance(doc, dict) or doc.get("asset", {}).get("version") != "2.0":
        raise ValueError
    pos, available = 20 + length, 0
    while pos < total:
        size, tag = struct.unpack_from("<I4s", data, pos)
        if size % 4 or pos + size + 8 > total:
            raise ValueError
        if tag == b"BIN\0":
            if available:
                raise ValueError
            available = size
        pos += 8 + size
    meshes, buffers = doc.get("meshes"), doc.get("buffers")
    if not isinstance(meshes, list) or not meshes or not isinstance(buffers, list) or not buffers:
        raise ValueError
    for resource in buffers + doc.get("images", []):
        if not isinstance(resource, dict):
            raise ValueError
        uri = resource.get("uri", "")
        if uri and not re.match(
            r"^data:(?:application/(?:octet-stream|gltf-buffer)|image/(?:png|jpeg|webp));base64,", uri
        ):
            raise Problem("Встройте текстуры и данные модели в GLB. Внешние файлы не загружаются.", "model")
    for idx, buffer in enumerate(buffers):
        count = buffer.get("byteLength")
        if type(count) is not int or count < 1 or count > MAX_FILE:
            raise ValueError
        if not buffer.get("uri") and (idx != 0 or count > available):
            raise ValueError
    return dict(model_version="2.0", meshes=len(meshes))


def fbx(data: bytes):
    if data.startswith(FBX):
        version = struct.unpack_from("<I", data, len(FBX))[0]
        if not 6400 <= version <= 7900 or len(data) < 64 or b"Objects" not in data:
            raise ValueError
    else:
        head = data[:65536]
        match = re.search(rb"\bFBXVersion:\s*(7[0-9]{3})\b", head)
        if not match or b"FBXHeaderExtension:" not in head or b"Objects:" not in data:
            raise ValueError
        version = int(match[1])
    return dict(model_version=str(version))


def inspect(name: str, data: bytes):
    ext = Path(name).suffix.lower()
    require(0 < len(data) <= MAX_FILE, f"{name} · нужен непустой файл до 128 МиБ", "weight")
    try:
        info = {".mp3": mp3, ".wav": wave, ".glb": glb, ".fbx": fbx}[ext](data)
    except (ValueError, KeyError, TypeError, RecursionError, AttributeError, IndexError, struct.error):
        raise Problem(
            f"{name} · проверьте формат и целостность файла",
            "audio" if ext in (".mp3", ".wav") else "model",
        ) from None
    return dict(mime=MIME[ext], **info)
