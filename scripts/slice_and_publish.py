#!/usr/bin/env python3
"""Auto-trim and slice 2x2 quad or 1x2 diptych V2 comics into images/<id>.webp,
rebuild data/vocab.json, and bump sw.js / js/app.js image cache versions.

Usage:
  python3 scripts/slice_and_publish.py quad <src.jpg> <tl_id> <tr_id> <bl_id> <br_id>
  python3 scripts/slice_and_publish.py diptych <src.jpg> <left_id> <right_id>
  python3 scripts/slice_and_publish.py finalize
"""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "images")


def dims(path: str) -> tuple[int, int]:
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=p=0", path
    ]).decode().strip()
    w, h = out.split(",")
    return int(w), int(h)


def find_box(raw: bytes, w: int, h: int, rx0: int, ry0: int, rx1: int, ry1: int, inset: int = 3):
    min_x, min_y = rx1, ry1
    max_x, max_y = rx0, ry0
    for y in range(ry0, ry1):
        row = y * w * 3
        for x in range(rx0, rx1):
            i = row + x * 3
            if raw[i] < 238 or raw[i + 1] < 238 or raw[i + 2] < 238:
                if x < min_x: min_x = x
                if x > max_x: max_x = x
                if y < min_y: min_y = y
                if y > max_y: max_y = y
    cw = max(64, (max_x - min_x) - inset * 2)
    ch = max(64, (max_y - min_y) - inset * 2)
    return min_x + inset, min_y + inset, cw, ch


def crop_to_webp(src: str, wid: str, cx: int, cy: int, cw: int, ch: int, scale_w: int = 560):
    os.makedirs(OUT, exist_ok=True)
    tmp = os.path.join(OUT, f"{wid}.tmp.png")
    out = os.path.join(OUT, f"{wid}.webp")
    subprocess.run([
        "ffmpeg", "-y", "-loglevel", "error", "-i", src,
        "-vf", f"crop={cw}:{ch}:{cx}:{cy},scale={scale_w}:-1:flags=lanczos",
        tmp
    ], check=True)
    subprocess.run(["cwebp", "-quiet", "-q", "82", tmp, "-o", out], check=True)
    os.remove(tmp)
    print(f"OK {wid}.webp ({cw}x{ch} -> {os.path.getsize(out) // 1024} KB)")


def slice_quad(src: str, ids: list[str]):
    w, h = dims(src)
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", src, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ])
    hw, hh = w // 2, h // 2
    regions = [
        (ids[0], 0, 0, hw, hh),
        (ids[1], hw, 0, w, hh),
        (ids[2], 0, hh, hw, h),
        (ids[3], hw, hh, w, h),
    ]
    for wid, rx0, ry0, rx1, ry1 in regions:
        cx, cy, cw, ch = find_box(raw, w, h, rx0, ry0, rx1, ry1, inset=3)
        crop_to_webp(src, wid, cx, cy, cw, ch, scale_w=560)


def slice_diptych(src: str, ids: list[str]):
    w, h = dims(src)
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", src, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ])
    hw = w // 2
    for wid, rx0, rx1 in ((ids[0], 0, hw), (ids[1], hw, w)):
        # Keep crisp comic outer frame on Before/After diptychs (inset=0)
        cx, cy, cw, ch = find_box(raw, w, h, rx0, 0, rx1, h, inset=0)
        crop_to_webp(src, wid, cx, cy, cw, ch, scale_w=600)


def bump_cache_version():
    sw_path = os.path.join(ROOT, "sw.js")
    app_path = os.path.join(ROOT, "js", "app.js")
    with open(sw_path, "r", encoding="utf-8") as f:
        sw = f.read()
    m_shell = re.search(r"scene-vocab-shell-v(\d+)", sw)
    m_img = re.search(r"scene-vocab-images-v(\d+)", sw)
    if m_shell and m_img:
        ns = int(m_shell.group(1)) + 1
        ni = int(m_img.group(1)) + 1
        sw = re.sub(r"scene-vocab-shell-v\d+", f"scene-vocab-shell-v{ns}", sw)
        sw = re.sub(r"scene-vocab-images-v\d+", f"scene-vocab-images-v{ni}", sw)
        with open(sw_path, "w", encoding="utf-8") as f:
            f.write(sw)
        with open(app_path, "r", encoding="utf-8") as f:
            app = f.read()
        app = re.sub(r"scene-vocab-images-v\d+", f"scene-vocab-images-v{ni}", app)
        with open(app_path, "w", encoding="utf-8") as f:
            f.write(app)
        print(f"Bumped caches -> shell-v{ns}, images-v{ni}")


def finalize():
    subprocess.run(["python3", os.path.join(ROOT, "scripts", "build_vocab.py")], check=True)
    bump_cache_version()


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    cmd = sys.argv[1]
    if cmd == "quad" and len(sys.argv) == 7:
        slice_quad(sys.argv[2], sys.argv[3:7])
    elif cmd == "diptych" and len(sys.argv) == 5:
        slice_diptych(sys.argv[2], sys.argv[3:5])
    elif cmd == "finalize":
        finalize()
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
