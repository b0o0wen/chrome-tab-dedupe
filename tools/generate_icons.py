#!/usr/bin/env python3
"""生成扩展图标：橙色圆角方块上叠放两个标签页，后面的标签页带叉号。"""

import os
from PIL import Image, ImageDraw

SCALE = 4


def render(size):
    s = size * SCALE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    def box(x0, y0, x1, y1):
        return [round(x0 * s), round(y0 * s), round(x1 * s), round(y1 * s)]

    # 背景圆角方块，带垂直渐变
    bg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    bg_px = bg.load()
    top = (251, 146, 60)
    bottom = (234, 88, 12)
    for y in range(s):
        t = y / max(s - 1, 1)
        color = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
        for x in range(s):
            bg_px[x, y] = color
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box(0.04, 0.04, 0.96, 0.96), radius=round(0.2 * s), fill=255)
    img.paste(bg, (0, 0), mask)

    # 后面的标签页（半透明白色）
    back = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(back).rounded_rectangle(
        box(0.38, 0.14, 0.86, 0.64), radius=round(0.07 * s), fill=(255, 255, 255, 170)
    )
    img = Image.alpha_composite(img, back)

    # 后面标签页上的叉号
    draw = ImageDraw.Draw(img)
    cx, cy, half = 0.75, 0.405, 0.052
    width = max(round(0.036 * s), 1)
    draw.line(box(cx - half, cy - half, cx + half, cy + half), fill=(234, 88, 12, 255), width=width)
    draw.line(box(cx - half, cy + half, cx + half, cy - half), fill=(234, 88, 12, 255), width=width)

    # 前面的标签页（不透明纯白）
    front = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(front).rounded_rectangle(
        box(0.14, 0.36, 0.62, 0.86), radius=round(0.07 * s), fill=(255, 255, 255, 255)
    )
    img = Image.alpha_composite(img, front)

    return img.resize((size, size), Image.LANCZOS)


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = os.path.join(root, "icons")
    os.makedirs(out_dir, exist_ok=True)
    for size in (16, 32, 48, 128):
        path = os.path.join(out_dir, f"icon{size}.png")
        render(size).save(path)
        print(path)


if __name__ == "__main__":
    main()
