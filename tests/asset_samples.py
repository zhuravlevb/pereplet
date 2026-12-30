"""Small, offline test inputs. Neither audio stream contains music."""

import json
import struct
import wave
from io import BytesIO


def silence(ms=600):
    stream = BytesIO()
    with wave.open(stream, "wb") as track:
        track.setnchannels(1)
        track.setsampwidth(2)
        track.setframerate(16000)
        track.writeframes(b"\0\0" * (16 * ms))
    return stream.getvalue()


def mp3():
    # MPEG-1 Layer III (128 kbps, 44.1 kHz), zero data and side information.
    frame = b"\xff\xfb\x90\xc0" + bytes(413)
    return b"ID3\x04" + bytes(6) + frame * 16


def tetrahedron(**overrides):
    points = [(1, 1, 1), (-1, -1, 1), (-1, 1, -1), (1, -1, -1)]
    triangles = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
    stream = b"".join(struct.pack("<3f", *points[i]) for i in triangles)
    doc = {
        "asset": {"version": "2.0", "generator": "Pereplet test"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "material": 0}]}],
        "materials": [
            {
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [0.09, 0.21, 0.98, 1],
                    "metallicFactor": 0.2,
                    "roughnessFactor": 0.6,
                },
            }
        ],
        "buffers": [{"byteLength": len(stream)}],
        "bufferViews": [{"buffer": 0, "byteLength": len(stream)}],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": 12,
                "type": "VEC3",
                "min": [-1, -1, -1],
                "max": [1, 1, 1],
            }
        ],
        **overrides,
    }
    meta = json.dumps(doc).encode()
    meta += b" " * (-len(meta) % 4)
    head = struct.pack("<4sIII4s", b"glTF", 2, 28 + len(meta) + len(stream), len(meta), b"JSON")
    return head + meta + struct.pack("<I4s", len(stream), b"BIN\0") + stream


def fbx():
    return b"""; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1001, "Geometry::Fold", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: -1,-1,0,1,-1,0,0,1,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 1002, "Model::Fold", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",1001,1002
\tC: "OO",1002,0
}
"""


def example():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    fixtures = json.loads((root / "tests/blocks.json").read_text())
    assets = {name: (root / "examples" / name).read_bytes() for name in ("field.png", "print.png")}
    assets.update({"Звук.wav": silence(), "Ещё.mp3": mp3(), "Грани.glb": tetrahedron(), "Сгиб.fbx": fbx()})
    return fixtures, assets
