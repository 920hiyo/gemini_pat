#!/usr/bin/env python3
"""
Gemini 猫娘 Live2D 分件骨骼自动导入工具（支持 v1 轻量版与 v2 全身版）。

用法:
  python scripts/import_rig_parts.py <源部件目录> [--out public/rig/gemini_v1] [--chroma-green]

功能:
  1. 扫描目录内符合分件规范的 PNG 文件（支持已透明 PNG，或通过 --chroma-green 自动绿幕去底）。
  2. 自动清理极低透明度噪点，按非透明边界裁切并记录原画布上的精确 bounds。
  3. 自动按解剖学规则推断每个部件的旋转轴心（pivot）、层级（zIndex）与父子关系（parent）。
  4. 导出裁切后的部件纹理、rig.json 以及可视化对齐检视图 rig_preview_map.png。
"""

from __future__ import annotations

import argparse
from collections import deque
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw

# 已知部件元数据定义：(zIndex, parent, overlay, pivot_rule)
# pivot_rule: (rx, ry) 为该部件 bounds 内的相对锚点比例 (0..1, 0..1)
PART_SPECS: dict[str, tuple[int, str, bool, tuple[float, float]]] = {
    # 尾巴（支持 v1 单段 tail 或 v2 三段 tail_1/2/3）
    "tail": (0, "body", False, (0.82, 0.42)),
    "tail_1": (0, "body", False, (0.82, 0.42)),
    "tail_2": (1, "tail_1", False, (0.82, 0.50)),
    "tail_3": (2, "tail_2", False, (0.82, 0.50)),
    # 后发（支持 v1 整块 back_hair 或 v2 三片拆分）
    "back_hair": (5, "head", False, (0.50, 0.22)),
    "back_hair_center": (4, "head", False, (0.50, 0.22)),
    "back_hair_R": (5, "head", False, (0.72, 0.14)),
    "back_hair_L": (6, "head", False, (0.28, 0.14)),
    # 躯干 / 裙摆 / 双腿 / 双臂
    "skirt_back": (8, "body", False, (0.50, 0.12)),
    "leg_R": (9, "body", False, (0.50, 0.08)),
    "leg_L": (10, "body", False, (0.50, 0.08)),
    "arm_R": (11, "body", False, (0.78, 0.16)),
    "arm_L": (14, "body", False, (0.22, 0.16)),
    "arm_R_upper": (11, "body", False, (0.78, 0.18)),
    "arm_R_lower": (12, "arm_R_upper", False, (0.68, 0.16)),
    "hand_R_open": (13, "arm_R_lower", False, (0.55, 0.22)),
    "arm_L_upper": (14, "body", False, (0.22, 0.18)),
    "arm_L_lower": (15, "arm_L_upper", False, (0.32, 0.16)),
    "hand_L_open": (16, "arm_L_lower", False, (0.45, 0.22)),
    "body": (18, "body", False, (0.50, 0.85)),
    "torso": (18, "body", False, (0.50, 0.82)),
    "skirt_front": (20, "body", False, (0.50, 0.10)),
    "neck": (22, "body", False, (0.50, 0.72)),
    # 头部基础与猫耳
    "ear_R": (24, "head", False, (0.70, 0.84)),
    "ear_L": (25, "head", False, (0.30, 0.84)),
    "face_base": (28, "head", False, (0.50, 0.82)),
    "blush": (29, "head", True, (0.50, 0.50)),
    # 眼睛（眼白 -> 虹膜 -> 上睫毛 / 闭眼 / 表情眼）
    "eye_R_sclera": (30, "head", False, (0.50, 0.50)),
    "eye_L_sclera": (31, "head", False, (0.50, 0.50)),
    "eye_R_iris": (32, "head", False, (0.50, 0.50)),
    "eye_L_iris": (33, "head", False, (0.50, 0.50)),
    "eye_R_lashes_upper": (34, "head", False, (0.50, 0.50)),
    "eye_L_lashes_upper": (35, "head", False, (0.50, 0.50)),
    "eye_R_closed": (36, "head", True, (0.50, 0.50)),
    "eye_L_closed": (37, "head", True, (0.50, 0.50)),
    "eye_R_happy": (38, "head", True, (0.50, 0.50)),
    "eye_L_happy": (39, "head", True, (0.50, 0.50)),
    "eye_R_shock": (40, "head", True, (0.50, 0.50)),
    "eye_L_shock": (41, "head", True, (0.50, 0.50)),
    # 嘴巴与元音口型
    "mouth_closed": (44, "head", False, (0.50, 0.50)),
    "mouth_open": (45, "head", True, (0.50, 0.50)),
    "mouth_happy": (46, "head", True, (0.50, 0.50)),
    "mouth_pout": (47, "head", True, (0.50, 0.50)),
    "mouth_a": (48, "head", True, (0.50, 0.50)),
    "mouth_i": (49, "head", True, (0.50, 0.50)),
    "mouth_u": (50, "head", True, (0.50, 0.50)),
    "mouth_e": (51, "head", True, (0.50, 0.50)),
    "mouth_o": (52, "head", True, (0.50, 0.50)),
    # 眉毛
    "brow_R": (54, "head", False, (0.50, 0.50)),
    "brow_L": (55, "head", False, (0.50, 0.50)),
    "brow_R_angry": (56, "head", True, (0.50, 0.50)),
    "brow_L_angry": (57, "head", True, (0.50, 0.50)),
    "brow_R_worry": (58, "head", True, (0.50, 0.50)),
    "brow_L_worry": (59, "head", True, (0.50, 0.50)),
    # 前发、呆毛与星辰发饰
    "hair_side_R": (62, "head", False, (0.65, 0.14)),
    "hair_side_L": (63, "head", False, (0.35, 0.14)),
    "bangs": (65, "head", False, (0.50, 0.16)),
    "bangs_front": (65, "head", False, (0.50, 0.16)),
    "hair_clip_star": (68, "head", False, (0.30, 0.25)),
    "ahoge": (70, "head", False, (0.50, 0.90)),
    "sweat": (74, "head", True, (0.50, 0.20)),
    # 可选前景道具/装扮
    "hand_chin": (76, "head", False, (0.40, 0.85)),
    "hand_paw_R": (77, "body", True, (0.75, 0.72)),
    "prop_black_cat": (78, "body", True, (0.50, 0.50)),
    "outfit_headphones": (80, "head", True, (0.50, 0.50)),
}


def chroma_key_green(img: Image.Image) -> Image.Image:
    """简易纯绿幕去底与去绿边（仅在 --chroma-green 启用时执行）。"""
    arr = np.array(img.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    rb_max = np.maximum(r, b)
    ge = g - rb_max

    strong = (ge > 35.0) & (g > 90.0)
    soft = (ge > 12.0) & (g > 60.0)
    bg = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    def seed(y: int, x: int) -> None:
        if not bg[y, x] and soft[y, x]:
            bg[y, x] = True
            q.append((y, x))

    for x in range(w):
        seed(0, x)
        seed(h - 1, x)
    for y in range(h):
        seed(y, 0)
        seed(y, w - 1)

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not bg[ny, nx]:
                if strong[ny, nx] or (soft[ny, nx] and ge[cy, cx] > 28.0):
                    bg[ny, nx] = True
                    q.append((ny, nx))

    alpha = arr[:, :, 3]
    alpha[bg] = 0.0
    spill = (~bg) & (g > rb_max)
    arr[spill, 1] = rb_max[spill] * 0.94 + arr[spill, 1] * 0.06
    alpha[alpha < 14.0] = 0.0
    arr[:, :, 3] = alpha
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def clean_alpha_dust(img: Image.Image, threshold: int = 8) -> Image.Image:
    """清除极低透明度脏点，避免裁切包围盒虚大。"""
    arr = np.array(img.convert("RGBA"), dtype=np.uint8)
    arr[arr[:, :, 3] < threshold, 3] = 0
    return Image.fromarray(arr)


def export_rig(src_dir: Path, out_dir: Path, chroma_green: bool = False) -> None:
    png_files = sorted(src_dir.glob("*.png"))
    if not png_files:
        print(f"❌ 目录中未找到任何 .png 部件文件: {src_dir}")
        sys.exit(1)

    parts_out = out_dir / "parts"
    parts_out.mkdir(parents=True, exist_ok=True)

    canvas_w = 0
    canvas_h = 0
    parts_meta: list[dict] = []
    composited_imgs: list[tuple[int, str, Image.Image, tuple[int, int, int, int], tuple[float, float]]] = []

    for idx, png_path in enumerate(png_files):
        pid = png_path.stem
        # 自动跳过仅作参考对齐用的基准母图
        if pid in {"base_apose", "reference", "rig_preview_map"}:
            print(f"ℹ️ 跳过参考母图: {png_path.name}")
            continue
        img = Image.open(png_path).convert("RGBA")
        if chroma_green:
            img = chroma_key_green(img)
        img = clean_alpha_dust(img)

        if canvas_w == 0:
            canvas_w, canvas_h = img.size
        elif img.size != (canvas_w, canvas_h):
            img = img.resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)

        bbox = img.getchannel("A").getbbox()
        if bbox is None:
            print(f"⚠️ 跳过全透明部件: {pid}")
            continue

        x0, y0, x1, y1 = bbox
        # 留 2px 抗锯齿安全边距
        x0 = max(0, x0 - 2)
        y0 = max(0, y0 - 2)
        x1 = min(canvas_w, x1 + 2)
        y1 = min(canvas_h, y1 + 2)
        bw, bh = x1 - x0, y1 - y0

        cropped = img.crop((x0, y0, x1, y1))
        cropped.save(parts_out / f"{pid}.png", "PNG")

        if pid in PART_SPECS:
            z_index, parent, overlay, (rx, ry) = PART_SPECS[pid]
        else:
            z_index, parent, overlay, (rx, ry) = (90 + idx, "body", False, (0.5, 0.5))

        px = round(x0 + bw * rx, 1)
        py = round(y0 + bh * ry, 1)

        parts_meta.append(
            {
                "id": pid,
                "zIndex": z_index,
                "bounds": {"x": x0, "y": y0, "w": bw, "h": bh},
                "pivot": [px, py],
                "overlay": overlay,
                "parent": parent,
            }
        )
        if not overlay:
            composited_imgs.append((z_index, pid, cropped, (x0, y0, x1, y1), (px, py)))

    parts_meta.sort(key=lambda p: p["zIndex"])
    by_id = {p["id"]: p for p in parts_meta}

    def center_of(pid: str, fallback: tuple[float, float]) -> list[float]:
        p = by_id.get(pid)
        if not p:
            return [round(fallback[0], 1), round(fallback[1], 1)]
        b = p["bounds"]
        return [round(b["x"] + b["w"] / 2.0, 1), round(b["y"] + b["h"] / 2.0, 1)]

    face = by_id.get("face_base")
    if face:
        fb = face["bounds"]
        head_pivot = [round(fb["x"] + fb["w"] * 0.5, 1), round(fb["y"] + fb["h"] * 0.92, 1)]
        neck_pivot = [head_pivot[0], round(min(canvas_h, head_pivot[1] + canvas_h * 0.025), 1)]
    else:
        head_pivot = [round(canvas_w * 0.5, 1), round(canvas_h * 0.42, 1)]
        neck_pivot = [round(canvas_w * 0.5, 1), round(canvas_h * 0.45, 1)]

    manifest = {
        "schema": "gemini-rig-1",
        "modelName": out_dir.name,
        "version": "1.0.0",
        "canvasWidth": canvas_w,
        "canvasHeight": canvas_h,
        "headPivot": head_pivot,
        "neckPivot": neck_pivot,
        "eyeRCenter": center_of("eye_R_iris", (canvas_w * 0.44, canvas_h * 0.31)),
        "eyeLCenter": center_of("eye_L_iris", (canvas_w * 0.56, canvas_h * 0.31)),
        "mouthCenter": center_of("mouth_closed", (canvas_w * 0.50, canvas_h * 0.38)),
        "parts": parts_meta,
    }

    rig_json_path = out_dir / "rig.json"
    rig_json_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # 输出可视化叠加与轴心检视图
    preview = Image.new("RGBA", (canvas_w, canvas_h), (24, 20, 46, 255))
    composited_imgs.sort(key=lambda item: item[0])
    for _, _, cropped, (x0, y0, _, _), _ in composited_imgs:
        preview.paste(cropped, (x0, y0), cropped)

    draw = ImageDraw.Draw(preview)
    for _, pid, _, (x0, y0, x1, y1), (px, py) in composited_imgs:
        draw.rectangle([x0, y0, x1, y1], outline=(165, 148, 255, 160), width=1)
        draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(246, 201, 106, 255))
    # 绘制头/颈轴心十字
    for cx, cy, col in ((*head_pivot, (255, 120, 180, 255)), (*neck_pivot, (100, 240, 200, 255))):
        draw.line([cx - 10, cy, cx + 10, cy], fill=col, width=2)
        draw.line([cx, cy - 10, cx, cy + 10], fill=col, width=2)

    preview.save(out_dir / "rig_preview_map.png", "PNG")
    print(f"✅ 已导入 {len(parts_meta)} 个分件到 {out_dir}")
    print(f"   - 清单: {rig_json_path}")
    print(f"   - 检视图: {out_dir / 'rig_preview_map.png'}")


def main() -> None:
    parser = argparse.ArgumentParser(description="导入 Gemini 猫娘 Live2D 分件并生成 rig.json")
    parser.add_argument("src_dir", type=Path, help="存放同尺寸透明（或绿幕）部件 PNG 的目录")
    parser.add_argument("--out", type=Path, default=Path("public/rig/gemini_v1"), help="输出 rig 包目录")
    parser.add_argument("--chroma-green", action="store_true", help="对输入部件执行绿幕去底")
    args = parser.parse_args()
    export_rig(args.src_dir, args.out, chroma_green=args.chroma_green)


if __name__ == "__main__":
    main()
