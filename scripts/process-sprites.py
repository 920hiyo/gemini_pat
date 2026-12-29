#!/usr/bin/env python3
"""
将纯绿幕（#00FF00）背景的 Q 版立绘批量抠图为统一尺寸的透明 PNG，
并自动生成 Tauri 2.0 所需的多尺寸应用图标。
"""

from collections import deque
from pathlib import Path
import sys
import numpy as np
from PIL import Image


def remove_green_screen(img: Image.Image) -> Image.Image:
    """
    使用边缘连通 Flood-Fill + 绿边溢出消除（Green Despill）抠除绿幕背景，
    保留角色内部的白蕾丝、紫金异色瞳与浅蓝紫发丝细节。
    """
    rgba = img.convert("RGBA")
    arr = np.array(rgba, dtype=np.float32)
    h, w, _ = arr.shape

    r = arr[:, :, 0]
    g = arr[:, :, 1]
    b = arr[:, :, 2]

    # 计算“绿色优势度”：纯绿幕下 G 远高于 max(R, B)
    rb_max = np.maximum(r, b)
    green_excess = g - rb_max

    # 判定明显绿幕像素（保守阈值，避免误伤人物）
    is_strong_bg = (green_excess > 35.0) & (g > 90.0)
    # 判定半透明绿边像素（用于抗锯齿边缘过渡）
    is_soft_bg = (green_excess > 12.0) & (g > 60.0)

    # 从图像四条边出发做 BFS 连通域填充，只移除与外部连通的背景区域
    bg_mask = np.zeros((h, w), dtype=bool)
    queue = deque()

    def try_seed(y: int, x: int) -> None:
        if not bg_mask[y, x] and is_soft_bg[y, x]:
            bg_mask[y, x] = True
            queue.append((y, x))

    for x in range(w):
        try_seed(0, x)
        try_seed(h - 1, x)
    for y in range(h):
        try_seed(y, 0)
        try_seed(y, w - 1)

    while queue:
        cy, cx = queue.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not bg_mask[ny, nx]:
                if is_strong_bg[ny, nx] or (is_soft_bg[ny, nx] and green_excess[cy, cx] > 28.0):
                    bg_mask[ny, nx] = True
                    queue.append((ny, nx))

    # 处理完全被头发/腿部/手臂围住的封闭绿幕空洞（如裙摆与双腿之间、手臂与身体之间）
    enclosed_green = (~bg_mask) & (green_excess > 65.0) & (g > 140.0) & (r < 140.0) & (b < 140.0)
    bg_mask |= enclosed_green

    # 扩展 1~2 像素边缘带用于抗锯齿柔化与绿边去溢出
    padded = np.pad(bg_mask, 2, mode="constant", constant_values=True)
    dilated1 = (
        padded[1:-3, 2:-2] | padded[3:-1, 2:-2] | padded[2:-2, 1:-3] | padded[2:-2, 3:-1]
        | padded[1:-3, 1:-3] | padded[1:-3, 3:-1] | padded[3:-1, 1:-3] | padded[3:-1, 3:-1]
    )
    dilated2 = (
        padded[0:-4, 2:-2] | padded[4:, 2:-2] | padded[2:-2, 0:-4] | padded[2:-2, 4:]
    ) | dilated1

    edge_band = (~bg_mask) & dilated2

    alpha = np.full((h, w), 255.0, dtype=np.float32)
    alpha[bg_mask] = 0.0

    # 边缘抗锯齿：根据边缘像素残留的绿色比例平滑衰减 Alpha
    edge_ge = np.clip(green_excess[edge_band], 0.0, 120.0)
    edge_factor = np.clip(1.0 - (edge_ge - 4.0) / 56.0, 0.0, 1.0)
    alpha[edge_band] = edge_factor * 255.0

    # 边缘绿色溢出消除（Despill）：角色本身配色为蓝紫/黑/白/金/粉，不含绿色；
    # 金色满足 R > G > B，因此仅对 G > max(R, B) 的像素压低绿通道，完全不伤金色瞳孔与星星发饰！
    global_green_spill = (~bg_mask) & (g > rb_max)
    # 边缘更强去绿，内部半透明裙摆轻度去绿保留织物质感
    edge_spill = global_green_spill & edge_band
    inner_spill = global_green_spill & (~edge_band)
    arr[edge_spill, 1] = rb_max[edge_spill] * 0.94 + arr[edge_spill, 1] * 0.06
    arr[inner_spill, 1] = rb_max[inner_spill] * 0.92 + arr[inner_spill, 1] * 0.08

    # 清除极低透明度噪点
    alpha[alpha < 18.0] = 0.0

    # 清除面积极小的孤立背景碎片（连通域 < 80 像素）
    fg = alpha >= 18.0
    visited = np.zeros((h, w), dtype=bool)
    for y in range(h):
        for x in range(w):
            if fg[y, x] and not visited[y, x]:
                comp = []
                q = deque([(y, x)])
                visited[y, x] = True
                while q:
                    cy, cx = q.popleft()
                    comp.append((cy, cx))
                    for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                        if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            q.append((ny, nx))
                if len(comp) < 80:
                    for cy, cx in comp:
                        alpha[cy, cx] = 0.0

    arr[:, :, 3] = alpha

    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def normalize_canvas(img: Image.Image, size: int = 512, pad_ratio: float = 0.06, anchor_bottom: bool = True) -> Image.Image:
    """裁剪角色包围盒并等比放入统一 512x512 透明画布，底部对齐避免切换状态跳动。"""
    alpha = img.getchannel("A")
    bbox = alpha.getbbox()
    if bbox is None:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))

    cropped = img.crop(bbox)
    cw, ch = cropped.size
    max_inner = int(size * (1.0 - pad_ratio * 2))
    scale = min(max_inner / cw, max_inner / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))

    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    offset_x = (size - nw) // 2
    if anchor_bottom:
        margin_bottom = int(size * pad_ratio)
        offset_y = size - margin_bottom - nh
    else:
        offset_y = (size - nh) // 2

    canvas.paste(resized, (offset_x, offset_y), resized)
    return canvas


def generate_tauri_icons(idle_sprite: Image.Image, icons_dir: Path) -> None:
    """基于待机立绘（头部聚焦裁剪）生成 Tauri 2.0 所需图标集。"""
    icons_dir.mkdir(parents=True, exist_ok=True)
    alpha = idle_sprite.getchannel("A")
    bbox = alpha.getbbox()
    if bbox:
        # 取角色上半身/头部区域作为桌面图标更清晰
        x0, y0, x1, y1 = bbox
        w = x1 - x0
        h = y1 - y0
        side = int(max(w, h * 0.62))
        cx = (x0 + x1) // 2
        cy = y0 + int(side * 0.48)
        left = max(0, cx - side // 2)
        top = max(0, cy - side // 2)
        right = min(idle_sprite.width, left + side)
        bottom = min(idle_sprite.height, top + side)
        crop = idle_sprite.crop((left, top, right, bottom))
    else:
        crop = idle_sprite

    # 制作带蓝紫星空圆角底板的 512x512 主图标
    base = Image.new("RGBA", (512, 512), (24, 18, 48, 255))
    icon_fg = normalize_canvas(crop, size=480, pad_ratio=0.04, anchor_bottom=False)
    base.paste(icon_fg, (16, 16), icon_fg)

    base.save(icons_dir / "icon.png")
    base.resize((32, 32), Image.Resampling.LANCZOS).save(icons_dir / "32x32.png")
    base.resize((128, 128), Image.Resampling.LANCZOS).save(icons_dir / "128x128.png")
    base.resize((256, 256), Image.Resampling.LANCZOS).save(icons_dir / "128x128@2x.png")
    base.save(
        icons_dir / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def main() -> None:
    if len(sys.argv) < 3:
        print("Usage: process-sprites.py <output_sprites_dir> <name=src_path> [...]")
        sys.exit(1)

    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    icons_dir = out_dir.parent.parent / "src-tauri" / "icons"

    for arg in sys.argv[2:]:
        name, src = arg.split("=", 1)
        src_path = Path(src)
        print(f"Processing {name} from {src_path} ...")
        raw = Image.open(src_path)
        cutout = remove_green_screen(raw)
        # dragged 状态居中对齐，其余状态统一底部对齐
        normalized = normalize_canvas(
            cutout,
            size=512,
            pad_ratio=0.05,
            anchor_bottom=(name != "dragged"),
        )
        out_path = out_dir / f"{name}.png"
        normalized.save(out_path, "PNG")
        print(f"  -> saved {out_path} ({normalized.size})")

        if name == "idle":
            generate_tauri_icons(normalized, icons_dir)
            print(f"  -> generated Tauri icons in {icons_dir}")


if __name__ == "__main__":
    main()
