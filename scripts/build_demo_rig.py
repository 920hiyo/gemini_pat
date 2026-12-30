#!/usr/bin/env python3
"""
基于 public/sprites/idle.png 自动构建可直接体验的 v1 原型分件包，
再调用 import_rig_parts.py 导出至 public/rig/gemini_v1/。

后续如用 AI 绘图或画师按 docs/live2d_parts_spec.md 手工拆出更精细的部件，
只需对新部件目录运行 `python scripts/import_rig_parts.py <目录>` 即可无缝替换。
"""

from __future__ import annotations

from pathlib import Path
import shutil
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from import_rig_parts import export_rig


def make_soft_ellipse_mask(h: int, w: int, cx: float, cy: float, rx: float, ry: float, feather: float = 2.0) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt(((xx - cx) / max(1.0, rx)) ** 2 + ((yy - cy) / max(1.0, ry)) ** 2)
    edge = feather / max(rx, ry)
    return np.clip((1.0 + edge - dist) / max(1e-4, edge * 2.0), 0.0, 1.0)


def blur_mask(mask: np.ndarray, radius: float) -> np.ndarray:
    img = Image.fromarray(np.clip(mask * 255.0, 0, 255).astype(np.uint8))
    return np.array(img.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255.0


def save_masked_layer(src_arr: np.ndarray, mask: np.ndarray, out_path: Path) -> None:
    out = src_arr.copy()
    out[:, :, 3] = np.clip(out[:, :, 3] * np.clip(mask, 0.0, 1.0), 0, 255)
    out[out[:, :, 3] < 6.0, 3] = 0.0
    Image.fromarray(out.astype(np.uint8)).save(out_path, "PNG")


def sample_skin_color(arr: np.ndarray) -> np.ndarray:
    """从脸颊中央干净皮肤区域采样基础肤色。"""
    patch = arr[172:184, 256:278, :3]
    return np.median(patch.reshape(-1, 3), axis=0)


def build_prototype_rig(idle_path: Path, out_dir: Path) -> None:
    src = Image.open(idle_path).convert("RGBA")
    arr = np.array(src, dtype=np.float32)
    h, w, _ = arr.shape

    work_dir = out_dir.parent / "_demo_raw_parts"
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    # 1. 呆毛 ahoge: 沿头顶发缝弧线精准分离
    ahoge_hard = (xx >= 248) & (xx <= 295) & (yy >= 24) & (yy <= 62)
    ahoge_mask = blur_mask(ahoge_hard.astype(np.float32), 0.9)
    save_masked_layer(arr, ahoge_mask, work_dir / "ahoge.png")

    # 2. 左右猫耳 ear_R（画面左）与 ear_L（画面右）：沿斜向耳根弧线提取
    ear_r_hard = (
        (xx >= 182) & (xx <= 246) & (yy >= 30) & (yy <= 104)
        & (yy <= 104.0 - (xx - 188.0) * 0.62)
    )
    ear_r_mask = blur_mask(ear_r_hard.astype(np.float32), 1.0)
    save_masked_layer(arr, ear_r_mask, work_dir / "ear_R.png")

    ear_l_hard = (
        (xx >= 290) & (xx <= 358) & (yy >= 34) & (yy <= 108)
        & (yy <= 108.0 - (350.0 - xx) * 0.62)
    )
    ear_l_mask = blur_mask(ear_l_hard.astype(np.float32), 1.0)
    save_masked_layer(arr, ear_l_mask, work_dir / "ear_L.png")

    # 3. 蓝紫蓬松大猫尾 tail（左下区域，严格避开右侧星空飘带）
    # 飘带位于尾巴右侧斜边界以右（约 x > 172）且亮度更低或带金色星纹
    tail_boundary_x = 175.0 - np.maximum(0.0, (yy - 348.0) * 0.14)
    is_pure_tail_blue = (b > r + 18.0) & (b > 145.0) & (g > 95.0)
    tail_hard = (
        (xx >= 106) & (xx <= tail_boundary_x) & (yy >= 332) & (yy <= 426)
        & ((xx <= 160) | is_pure_tail_blue)
    )
    tail_mask = blur_mask(tail_hard.astype(np.float32), 0.8)
    save_masked_layer(arr, tail_mask, work_dir / "tail.png")

    # 4. 两侧长卷发后发幕布 back_hair_R（画面左）与 back_hair_L（画面右）
    # 仅包含位于领口以下且在衣服外侧的蓝紫长卷发，避免和中间深紫袖子/裙摆互相干扰
    is_light_hair = (b > 165.0) & (r > 105.0) & (g > 100.0)
    left_hair_hard = (
        (xx >= 108) & (xx <= 204) & (yy >= 165) & (yy <= 332)
        & ((xx <= 174) | (is_light_hair & (xx <= 198)))
    )
    right_hair_hard = (
        (xx >= 322) & (xx <= 406) & (yy >= 165) & (yy <= 338)
        & ((xx >= 352) | (is_light_hair & (xx >= 328)))
    )
    bh_r_mask = blur_mask(left_hair_hard.astype(np.float32), 1.4)
    bh_l_mask = blur_mask(right_hair_hard.astype(np.float32), 1.4)
    save_masked_layer(arr, bh_r_mask, work_dir / "back_hair_R.png")
    save_masked_layer(arr, bh_l_mask, work_dir / "back_hair_L.png")

    # 5. 身体 body（领口以下服装/双臂/双腿/靴子，完整扣除尾巴与外侧长卷发）
    body_y = np.clip((yy - 188.0) / 8.0, 0.0, 1.0)
    body_mask = body_y * np.clip(1.0 - tail_mask * 1.25, 0.0, 1.0) * np.clip(1.0 - (bh_r_mask + bh_l_mask) * 1.15, 0.0, 1.0)
    save_masked_layer(arr, body_mask, work_dir / "body.png")

    # 6. 脖子衔接层 neck（填补头部歪头/点头时下巴与领口之间的空隙）
    skin = sample_skin_color(arr)
    neck_img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    nd = ImageDraw.Draw(neck_img)
    neck_rgb = tuple(int(c) for c in np.clip(skin * 0.94, 0, 255))
    nd.rounded_rectangle([252, 180, 284, 206], radius=9, fill=(*neck_rgb, 255))
    neck_img = neck_img.filter(ImageFilter.GaussianBlur(0.8))
    neck_img.save(work_dir / "neck.png", "PNG")

    # 7. 眼睛四层提取：eye_R（画面左·紫瞳）与 eye_L（画面右·金瞳）
    eye_specs = [
        ("R", 237.5, 160.0, 15.5, 9.5, 240.0, 160.5, 10.5, 9.2, (212, 145, 258, 163)),
        ("L", 297.5, 164.5, 15.0, 9.2, 294.5, 165.0, 10.2, 8.8, (279, 152, 324, 168)),
    ]

    # 构建纯净头部底图 face_base：干净裁掉外露猫耳与呆毛（无半透明残影），底部按弧线包住下巴与鬓发
    chin_curve_y = 200.0 - 0.0005 * ((xx - 266.0) ** 2)
    head_y = np.clip((chin_curve_y - yy) / 8.0, 0.0, 1.0)
    # 沿耳根内缩 4px 完全裁干净猫耳，避免留下半透明白影
    ear_r_cut = blur_mask(((xx >= 182) & (xx <= 244) & (yy >= 30) & (yy <= 99.0 - (xx - 188.0) * 0.62)).astype(np.float32), 0.8)
    ear_l_cut = blur_mask(((xx >= 292) & (xx <= 358) & (yy >= 34) & (yy <= 103.0 - (350.0 - xx) * 0.62)).astype(np.float32), 0.8)
    ahoge_cut = blur_mask(((xx >= 248) & (xx <= 295) & (yy >= 24) & (yy <= 58)).astype(np.float32), 0.8)

    face_mask = head_y * (1.0 - ear_r_cut) * (1.0 - ear_l_cut) * (1.0 - ahoge_cut)
    face_arr = arr.copy()
    face_arr[:, :, 3] = np.clip(face_arr[:, :, 3] * np.clip(face_mask, 0.0, 1.0), 0, 255)
    face_arr[face_arr[:, :, 3] < 8.0, 3] = 0.0

    lash_ink = (48, 30, 68)
    luma = 0.299 * r + 0.587 * g + 0.114 * b

    for side, scx, scy, srx, sry, icx, icy, irx, iry, (lx0, ly0, lx1, ly1) in eye_specs:
        # 7a. 眼白（顶部柔和淡灰紫投影）
        sclera_img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sclera_img)
        sd.ellipse([scx - srx, scy - sry, scx + srx, scy + sry], fill=(255, 251, 254, 255))
        shadow_band = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        sbd = ImageDraw.Draw(shadow_band)
        sbd.rectangle([scx - srx - 2, scy - sry - 2, scx + srx + 2, scy - sry * 0.25], fill=(215, 206, 236, 95))
        shadow_band = shadow_band.filter(ImageFilter.GaussianBlur(2.0))
        sclera_arr = np.array(sclera_img, dtype=np.float32)
        sh_arr = np.array(shadow_band, dtype=np.float32)
        sa = (sh_arr[:, :, 3:4] / 255.0) * (sclera_arr[:, :, 3:4] / 255.0)
        sclera_arr[:, :, :3] = sclera_arr[:, :, :3] * (1.0 - sa) + sh_arr[:, :, :3] * sa
        Image.fromarray(np.clip(sclera_arr, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.4)).save(
            work_dir / f"eye_{side}_sclera.png", "PNG"
        )

        # 7b. 虹膜（原图提取真实紫瞳 / 金瞳）
        iris_mask = make_soft_ellipse_mask(h, w, icx, icy, irx, iry, feather=1.4)
        top_dark_lash = (yy < icy - iry * 0.58) & (luma < 75.0)
        iris_mask = iris_mask * (~top_dark_lash).astype(np.float32)
        save_masked_layer(arr, iris_mask, work_dir / f"eye_{side}_iris.png")

        # 7c. 上睫毛与眼线
        lash_zone = (xx >= lx0) & (xx <= lx1) & (yy >= ly0) & (yy <= ly1)
        is_dark_ink = (luma < 105.0) & (a > 120.0)
        lash_mask = blur_mask((lash_zone & is_dark_ink).astype(np.float32), 0.45)
        save_masked_layer(arr, lash_mask, work_dir / f"eye_{side}_lashes_upper.png")

        # 7d. 4倍超采样抗锯齿精细闭眼弧线与开心弯月笑眼（两端收尖，贴合原画纤细睫毛质感）
        scale4 = 4
        closed_hi = Image.new("RGBA", (w * scale4, h * scale4), (0, 0, 0, 0))
        cd = ImageDraw.Draw(closed_hi)
        cd.arc(
            [(scx - srx - 1) * scale4, (scy - sry * 0.8) * scale4, (scx + srx + 1) * scale4, (scy + sry * 0.85) * scale4],
            start=16,
            end=164,
            fill=(*lash_ink, 245),
            width=11,
        )
        closed_hi.resize((w, h), Image.Resampling.LANCZOS).save(work_dir / f"eye_{side}_closed.png", "PNG")

        happy_hi = Image.new("RGBA", (w * scale4, h * scale4), (0, 0, 0, 0))
        hd = ImageDraw.Draw(happy_hi)
        hd.arc(
            [(scx - srx) * scale4, (scy - sry * 0.45) * scale4, (scx + srx) * scale4, (scy + sry * 1.15) * scale4],
            start=196,
            end=344,
            fill=(*lash_ink, 245),
            width=11,
        )
        happy_hi.resize((w, h), Image.Resampling.LANCZOS).save(work_dir / f"eye_{side}_happy.png", "PNG")

        # 7e. 在 face_base 上完整补全左右眼眶皮肤（包括紫瞳区域，仅保留眼眶上方极少数刘海发梢）
        eye_inpaint = make_soft_ellipse_mask(h, w, scx, scy - 0.5, srx + 3.8, sry + 3.8, feather=2.2)
        upper_bangs = (yy < scy - sry * 0.65) & (b > r + 15.0) & (b > 165.0)
        inpaint_k = np.maximum(eye_inpaint * (~upper_bangs).astype(np.float32), lash_mask)
        for ch in range(3):
            face_arr[:, :, ch] = face_arr[:, :, ch] * (1.0 - inpaint_k) + skin[ch] * inpaint_k

    # 8. 嘴巴提取与多口型生成（闭嘴直接取原图精致小嘴像素，张嘴用 4 倍超采样柔润绘制）
    mcx, mcy = 268.5, 184.0
    mouth_zone = make_soft_ellipse_mask(h, w, mcx, mcy, 6.5, 4.5, feather=1.2)
    # 直接保留原图的小嘴像素（按与周围肤色色差提取透明掩码，100% 还原原画质感）
    color_diff = np.linalg.norm(arr[:, :, :3] - skin[None, None, :], axis=2)
    orig_mouth_alpha = np.clip((color_diff - 10.0) / 26.0, 0.0, 1.0) * mouth_zone
    save_masked_layer(arr, orig_mouth_alpha, work_dir / "mouth_closed.png")

    scale4 = 4
    mouth_open_hi = Image.new("RGBA", (w * scale4, h * scale4), (0, 0, 0, 0))
    mod = ImageDraw.Draw(mouth_open_hi)
    mod.ellipse(
        [(mcx - 5.2) * scale4, (mcy - 2.6) * scale4, (mcx + 5.2) * scale4, (mcy + 5.4) * scale4],
        fill=(226, 124, 140, 240),
        outline=(128, 74, 88, 235),
        width=5,
    )
    mod.ellipse(
        [(mcx - 3.0) * scale4, (mcy + 1.2) * scale4, (mcx + 3.0) * scale4, (mcy + 4.8) * scale4],
        fill=(252, 174, 184, 240),
    )
    mouth_open_hi.resize((w, h), Image.Resampling.LANCZOS).save(work_dir / "mouth_open.png", "PNG")

    mouth_happy_hi = Image.new("RGBA", (w * scale4, h * scale4), (0, 0, 0, 0))
    mhd = ImageDraw.Draw(mouth_happy_hi)
    mhd.chord(
        [(mcx - 6.8) * scale4, (mcy - 3.4) * scale4, (mcx + 6.8) * scale4, (mcy + 7.2) * scale4],
        start=0,
        end=180,
        fill=(236, 134, 150, 240),
        outline=(128, 74, 88, 235),
        width=5,
    )
    mouth_happy_hi.resize((w, h), Image.Resampling.LANCZOS).save(work_dir / "mouth_happy.png", "PNG")

    mouth_pout_hi = Image.new("RGBA", (w * scale4, h * scale4), (0, 0, 0, 0))
    mpd = ImageDraw.Draw(mouth_pout_hi)
    mpd.arc(
        [(mcx - 5.5) * scale4, (mcy - 1.5) * scale4, (mcx + 5.5) * scale4, (mcy + 6.0) * scale4],
        start=196,
        end=344,
        fill=(132, 76, 90, 240),
        width=6,
    )
    mouth_pout_hi.resize((w, h), Image.Resampling.LANCZOS).save(work_dir / "mouth_pout.png", "PNG")

    for ch in range(3):
        face_arr[:, :, ch] = face_arr[:, :, ch] * (1.0 - mouth_zone) + skin[ch] * mouth_zone

    Image.fromarray(np.clip(face_arr, 0, 255).astype(np.uint8)).save(work_dir / "face_base.png", "PNG")

    # 9. 半透明红晕叠加层 blush
    blush = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(blush)
    bd.ellipse([214, 168, 246, 184], fill=(255, 138, 174, 145))
    bd.ellipse([288, 172, 320, 188], fill=(255, 138, 174, 145))
    blush = blush.filter(ImageFilter.GaussianBlur(5.0))
    blush.save(work_dir / "blush.png", "PNG")

    export_rig(work_dir, out_dir, chroma_green=False)
    shutil.rmtree(work_dir, ignore_errors=True)


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    build_prototype_rig(root / "public" / "sprites" / "idle.png", root / "public" / "rig" / "gemini_v1")
