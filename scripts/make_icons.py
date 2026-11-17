"""生成拾音应用的 PNG 图标（应用图标 + 托盘图标）。

设计：深色圆角方块 + 强调色渐变波形，无第三方素材版权问题。
用法：python scripts/make_icons.py
"""
from __future__ import annotations

import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "resources")


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def rounded_rect_mask(size: int, radius: float) -> list[list[float]]:
    """返回 size x size 的圆角矩形遮罩（0..1，超采样 4x4 抗锯齿）。"""
    ss = 4
    mask: list[list[float]] = []
    for y in range(size):
        row = []
        for x in range(size):
            hits = 0
            for sy in range(ss):
                for sx in range(ss):
                    px = x + (sx + 0.5) / ss
                    py = y + (sy + 0.5) / ss
                    dx = max(radius - px, px - (size - radius), 0.0)
                    dy = max(radius - py, py - (size - radius), 0.0)
                    if math.hypot(dx, dy) <= radius:
                        hits += 1
            row.append(hits / (ss * ss))
        mask.append(row)
    return mask


def make_icon(size: int, bg_top: tuple[int, int, int], bg_bottom: tuple[int, int, int]) -> bytes:
    """生成 RGBA PNG 字节。"""
    radius = size * 0.22
    mask = rounded_rect_mask(size, radius)

    # 波形柱：5 根，居中，高度按大小缩放
    bars = 5
    bar_width = max(2.0, size * 0.062)
    gap = max(1.5, size * 0.052)
    total_width = bars * bar_width + (bars - 1) * gap
    start_x = (size - total_width) / 2
    heights = [0.30, 0.52, 0.72, 0.48, 0.26]
    bar_heights = [h * size for h in heights]
    bar_radius = bar_width / 2

    pixels = bytearray()
    for y in range(size):
        pixels.append(0)  # PNG filter type: none
        for x in range(size):
            alpha = mask[y][x]
            if alpha <= 0.001:
                pixels.extend((0, 0, 0, 0))
                continue
            # 背景垂直渐变
            t = y / max(1, size - 1)
            r = int(lerp(bg_top[0], bg_bottom[0], t))
            g = int(lerp(bg_top[1], bg_bottom[1], t))
            b = int(lerp(bg_top[2], bg_bottom[2], t))

            # 波形柱（白/浅色）
            for index in range(bars):
                cx = start_x + index * (bar_width + gap) + bar_width / 2
                bar_h = bar_heights[index]
                top = (size - bar_h) / 2
                bottom = top + bar_h
                if abs(x - cx) <= bar_radius and top <= y <= bottom:
                    # 端头圆角
                    if y < top + bar_radius:
                        if math.hypot(x - cx, y - (top + bar_radius)) > bar_radius:
                            continue
                    if y > bottom - bar_radius:
                        if math.hypot(x - cx, y - (bottom - bar_radius)) > bar_radius:
                            continue
                    r, g, b = 245, 248, 255
                    break

            pixels.extend((r, g, b, int(alpha * 255)))
    return encode_png(size, size, bytes(pixels))


def encode_png(width: int, height: int, raw: bytes) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(raw, 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def write(path: str, data: bytes) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data)
    print(f"wrote {path} ({len(data)} bytes)")


def main() -> None:
    write(os.path.join(OUT_DIR, "icon.png"), make_icon(512, (74, 96, 190), (108, 58, 176)))
    write(os.path.join(OUT_DIR, "tray.png"), make_icon(32, (74, 96, 190), (108, 58, 176)))
    write(os.path.join(OUT_DIR, "tray@2x.png"), make_icon(64, (74, 96, 190), (108, 58, 176)))


if __name__ == "__main__":
    main()
