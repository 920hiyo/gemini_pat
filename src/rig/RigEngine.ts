import type { PetMood } from '../types/pet';
import { Spring1D, clamp, lerp, smoothstep } from './spring';
import type { RigControlInput, RigManifest, RigPartDef } from './types';

/** 复用静态精绘的高表现力整图姿势，与 Live2D 待机实时骨骼平滑过渡衔接 */
const POSE_OVERLAY_SPRITES: Partial<Record<PetMood, string>> = {
  happy: '/sprites/happy.png',
  angry: '/sprites/angry.png',
  sleepy: '/sprites/sleepy.png',
  dragged: '/sprites/dragged.png',
};

const POSE_TRANSITION_SEC = 0.24;

/** 各部位伪 3D 转头视差深度（正值随转头同向移动，负值反向营造纵深） */
const DEPTH_X: Record<string, number> = {
  back_hair: -4.5,
  back_hair_center: -5.0,
  back_hair_R: -3.5,
  back_hair_L: -3.5,
  ear_R: 2.5,
  ear_L: 2.5,
  face_base: 0.0,
  blush: 4.5,
  eye: 7.0,
  brow: 7.5,
  mouth: 5.5,
  bangs: 9.5,
  bangs_front: 9.5,
  hair_side_R: 7.0,
  hair_side_L: 7.0,
  hair_clip_star: 8.0,
  ahoge: 4.5,
};

const DEPTH_Y: Record<string, number> = {
  back_hair: -4.0,
  back_hair_center: -4.5,
  back_hair_R: -3.0,
  back_hair_L: -3.0,
  ear_R: -1.5,
  ear_L: -1.5,
  face_base: 0.0,
  blush: 2.5,
  eye: 4.0,
  brow: 4.5,
  mouth: 3.0,
  bangs: 5.5,
  bangs_front: 5.5,
  hair_side_R: 3.5,
  hair_side_L: 3.5,
  hair_clip_star: 3.0,
  ahoge: -2.5,
};

const BLINK_DURATION = 0.2;
const VISEME_IDS = ['mouth_a', 'mouth_o', 'mouth_e', 'mouth_i', 'mouth_u'] as const;

interface EyeScratch {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

/**
 * Gemini 猫娘实时 2D 分件骨骼引擎（HTML5 Canvas 2D 硬件加速）：
 * - 兼容 v1 精简分件包与 v2 进阶分件包（三段尾巴/三片后发/元音口型/独立四肢）
 * - 支持眼白遮罩裁剪的平滑眼球追踪（source-atop）
 * - 支持平滑上眼睑闭眼与开心弯月笑眼过渡（destination-in）
 * - 支持伪 3D 视差转头、颈部斜切、多部位阻尼弹簧物理、随机抖耳与连续摸头反馈
 */
export class Live2DRigEngine {
  private manifest: RigManifest | null = null;
  private partsById = new Map<string, RigPartDef>();
  private orderedParts: RigPartDef[] = [];
  private textures = new Map<string, HTMLImageElement>();
  private poseSprites = new Map<PetMood, HTMLImageElement>();
  private eyeScratch: Record<'R' | 'L', EyeScratch | null> = { R: null, L: null };
  private rigLayerCanvas: HTMLCanvasElement | null = null;
  private loaded = false;

  // Live2D 实时骨骼 <-> 精绘表情整图平滑交叉过渡状态
  private activeOverlayMood: PetMood | null = null;
  private prevOverlayMood: PetMood | null = null;
  private overlayBlend = 0; // 0 = 纯 Live2D 骨骼，1 = 纯精绘表情
  private overlaySwapBlend = 1; // 两个精绘表情直接切换时的平滑进度（如 happy -> dragged）

  // 实时物理与状态变量
  private t = 0;
  private gx = 0;
  private gy = 0;
  private hx = 0;
  private hy = 0;
  private idleGazeX = 0;
  private idleGazeY = 0;
  private nextIdleGazeIn = 2.6;

  // 眨眼状态
  private blinkTimer = -1;
  private nextBlinkIn = 1.8;
  private doubleBlink = false;
  private blinkOpen = 1;

  // 表情渐变状态
  private lidOpen = 1;
  private happyEyeK = 0;
  private blushK = 0;
  private patK = 0;
  private mouthOpenK = 0;
  private talkPhase = 0;
  private activeVisemeIdx = 0;

  // 随机抖耳状态
  private earTwitchTimer = -1;
  private earTwitchSide: 'R' | 'L' = 'R';
  private nextTwitchIn = 4.2;

  // 独立阻尼弹簧
  private readonly tail1Spring = new Spring1D(26, 3.4);
  private readonly tail2Spring = new Spring1D(32, 3.8);
  private readonly tail3Spring = new Spring1D(38, 4.0);
  private readonly hairRSpring = new Spring1D(36, 4.8);
  private readonly hairLSpring = new Spring1D(36, 4.8);
  private readonly bangsSpring = new Spring1D(78, 8.2);
  private readonly ahogeSpring = new Spring1D(68, 4.4);
  private readonly earRSpring = new Spring1D(150, 10.5);
  private readonly earLSpring = new Spring1D(150, 10.5);
  private readonly bodyRollSpring = new Spring1D(44, 8.0);
  private squish = 0;
  private prevHx = 0;

  async load(basePath = '/rig/gemini_v1'): Promise<boolean> {
    try {
      const resp = await fetch(`${basePath}/rig.json`);
      if (!resp.ok) return false;
      const manifest = (await resp.json()) as RigManifest;
      const entries = await Promise.all(
        manifest.parts.map(
          (part) =>
            new Promise<[string, HTMLImageElement | null]>((resolve) => {
              const img = new Image();
              img.src = `${basePath}/parts/${part.id}.png`;
              img.onload = () => resolve([part.id, img]);
              img.onerror = () => resolve([part.id, null]);
            })
        )
      );

      this.textures.clear();
      this.partsById.clear();
      for (const [id, img] of entries) {
        if (img) this.textures.set(id, img);
      }
      for (const p of manifest.parts) {
        if (this.textures.has(p.id)) {
          this.partsById.set(p.id, p);
        }
      }
      this.orderedParts = manifest.parts
        .filter((p) => this.textures.has(p.id))
        .sort((a, b) => a.zIndex - b.zIndex);
      this.manifest = manifest;

      // 同步预加载 4 套精绘表情整图（happy / angry / sleepy / dragged），用于 Live2D 混合过渡复用
      const poseEntries = await Promise.all(
        (Object.entries(POSE_OVERLAY_SPRITES) as Array<[PetMood, string]>).map(
          ([moodKey, url]) =>
            new Promise<[PetMood, HTMLImageElement | null]>((resolve) => {
              const img = new Image();
              img.src = url;
              img.onload = () => resolve([moodKey, img]);
              img.onerror = () => resolve([moodKey, null]);
            })
        )
      );
      this.poseSprites.clear();
      for (const [moodKey, img] of poseEntries) {
        if (img) this.poseSprites.set(moodKey, img);
      }

      this.loaded = this.orderedParts.length > 0;
      return this.loaded;
    } catch {
      this.loaded = false;
      return false;
    }
  }

  isReady(): boolean {
    return this.loaded && this.manifest !== null;
  }

  triggerSquish(strength = 0.55): void {
    this.squish = Math.min(1, Math.max(this.squish, strength));
    this.ahogeSpring.impulse((Math.random() > 0.5 ? 1 : -1) * 18 * strength);
    this.earRSpring.impulse(-22 * strength);
    this.earLSpring.impulse(22 * strength);
    this.tail1Spring.impulse(15 * strength);
  }

  step(dt: number, input: RigControlInput): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.t += safeDt;

    // 1. 视线与头部跟随（眼睛先行、头部稍缓滞后）
    this.nextIdleGazeIn -= safeDt;
    if (this.nextIdleGazeIn <= 0) {
      this.nextIdleGazeIn = 2.4 + Math.random() * 3.6;
      this.idleGazeX = (Math.random() - 0.5) * 0.55;
      this.idleGazeY = (Math.random() - 0.5) * 0.35;
    }

    let targetGx = input.eyeFollowEnabled ? clamp(input.gazeX, -1, 1) : this.idleGazeX;
    let targetGy = input.eyeFollowEnabled ? clamp(input.gazeY, -1, 1) : this.idleGazeY;

    if (input.mood === 'sleepy') {
      targetGx *= 0.25;
      targetGy = -0.35;
    } else if (input.mood === 'dragged' || input.isDragging) {
      targetGx = Math.sin(this.t * 4.2) * 0.35;
      targetGy = 0.25;
    }

    const gazeFollowRate = 1 - Math.exp(-safeDt * 11.5);
    const headFollowRate = 1 - Math.exp(-safeDt * 5.2);
    this.gx = lerp(this.gx, targetGx, gazeFollowRate);
    this.gy = lerp(this.gy, targetGy, gazeFollowRate);
    this.hx = lerp(this.hx, targetGx * 0.82, headFollowRate);
    this.hy = lerp(this.hy, targetGy * 0.65, headFollowRate);

    const headVelX = (this.hx - this.prevHx) / safeDt;
    this.prevHx = this.hx;

    // 2. 自动眨眼（偶尔触发萌系双眨眼）
    if (this.blinkTimer >= 0) {
      this.blinkTimer += safeDt;
      const u = this.blinkTimer / BLINK_DURATION;
      if (u >= 1) {
        this.blinkOpen = 1;
        if (this.doubleBlink) {
          this.doubleBlink = false;
          this.blinkTimer = 0;
        } else {
          this.blinkTimer = -1;
          this.nextBlinkIn = 2.4 + Math.random() * 3.6;
        }
      } else {
        // 快闭稍缓睁
        this.blinkOpen = u < 0.42 ? 1 - smoothstep(u / 0.42) : smoothstep((u - 0.42) / 0.58);
      }
    } else {
      this.nextBlinkIn -= safeDt;
      if (this.nextBlinkIn <= 0 && input.mood !== 'sleepy') {
        this.blinkTimer = 0;
        this.doubleBlink = Math.random() < 0.18;
      }
    }

    // 3. 表情眼睑、弯月笑眼、摸头与红晕渐变
    const patTarget = input.isPatting ? 1 : 0;
    this.patK = lerp(this.patK, patTarget, 1 - Math.exp(-safeDt * 9));

    let targetLid = 1;
    let targetHappy = 0;
    let targetBlush = 0.15;

    if (input.isPatting || input.mood === 'happy') {
      targetHappy = 1;
      targetLid = 0.95;
      targetBlush = 0.95;
    } else if (input.mood === 'sleepy') {
      targetLid = 0.08;
      targetBlush = 0.35;
    } else if (input.mood === 'angry') {
      targetLid = 0.78;
      targetBlush = 0.55;
    } else if (input.mood === 'dragged' || input.isDragging) {
      targetLid = 1.0;
      targetBlush = 0.78;
    } else if (input.isThinking) {
      targetLid = 0.86;
      targetBlush = 0.25;
    }

    this.happyEyeK = lerp(this.happyEyeK, targetHappy, 1 - Math.exp(-safeDt * 10));
    this.blushK = lerp(this.blushK, targetBlush, 1 - Math.exp(-safeDt * 6));
    const baseLid = lerp(this.lidOpen, targetLid, 1 - Math.exp(-safeDt * 9));
    this.lidOpen = baseLid;

    // 4. 说话口型同步
    if (input.isTalking) {
      this.talkPhase += safeDt * 13.5;
      const wave = 0.5 + 0.5 * Math.sin(this.talkPhase) * Math.cos(this.talkPhase * 0.47);
      this.mouthOpenK = lerp(this.mouthOpenK, clamp(wave * 1.15, 0.15, 1), 1 - Math.exp(-safeDt * 18));
      if (Math.floor(this.talkPhase / 2.2) !== this.activeVisemeIdx) {
        this.activeVisemeIdx = Math.floor(this.talkPhase / 2.2) % VISEME_IDS.length;
      }
    } else {
      this.mouthOpenK = lerp(this.mouthOpenK, 0, 1 - Math.exp(-safeDt * 14));
    }

    // 5. 随机可爱抖耳
    if (this.earTwitchTimer >= 0) {
      this.earTwitchTimer += safeDt;
      if (this.earTwitchTimer > 0.26) {
        this.earTwitchTimer = -1;
        this.nextTwitchIn = 3.6 + Math.random() * 5.4;
      }
    } else {
      this.nextTwitchIn -= safeDt;
      if (this.nextTwitchIn <= 0 && input.mood !== 'sleepy') {
        this.earTwitchTimer = 0;
        this.earTwitchSide = Math.random() > 0.5 ? 'R' : 'L';
      }
    }

    // 6. 阻尼弹簧物理步进
    const tailFreq =
      input.mood === 'happy' || input.isPatting
        ? 4.6
        : input.mood === 'angry'
        ? 5.8
        : input.mood === 'sleepy'
        ? 0.9
        : 2.1;
    const tailAmp =
      input.mood === 'happy' || input.isPatting
        ? 11.5
        : input.mood === 'angry'
        ? 8.0
        : input.mood === 'dragged' || input.isDragging
        ? 13.0
        : input.mood === 'sleepy'
        ? 2.2
        : 5.5;

    const tailTarget = Math.sin(this.t * tailFreq) * tailAmp;
    this.tail1Spring.step(tailTarget, safeDt, -headVelX * 1.4);
    this.tail2Spring.step(this.tail1Spring.x * 1.15, safeDt);
    this.tail3Spring.step(this.tail2Spring.x * 1.12, safeDt);

    const hairSway = Math.sin(this.t * 1.85) * 2.2 - headVelX * 2.8;
    this.hairRSpring.step(hairSway + this.hx * 3.0, safeDt);
    this.hairLSpring.step(-hairSway * 0.85 + this.hx * 3.0, safeDt);
    this.bangsSpring.step(-headVelX * 1.8 + Math.sin(this.t * 2.1) * 0.9, safeDt);

    const ahogeTarget = Math.sin(this.t * 3.0) * 3.8 - headVelX * 5.2 + (input.mood === 'angry' ? Math.sin(this.t * 22) * 4.5 : 0);
    this.ahogeSpring.step(ahogeTarget, safeDt);

    const earFlatten =
      this.patK * 15.0 +
      (input.mood === 'sleepy' ? 9.5 : 0) +
      (input.mood === 'dragged' || input.isDragging ? 12.0 : 0) -
      (input.mood === 'angry' ? 6.5 : 0);
    const twitchPulse = this.earTwitchTimer >= 0 ? Math.sin((this.earTwitchTimer / 0.26) * Math.PI) * 14.0 : 0;
    this.earRSpring.step(-earFlatten - (this.earTwitchSide === 'R' ? twitchPulse : 0), safeDt, -headVelX * 2.5);
    this.earLSpring.step(earFlatten + (this.earTwitchSide === 'L' ? twitchPulse : 0), safeDt, -headVelX * 2.5);

    const rollTarget =
      input.mood === 'dragged' || input.isDragging
        ? Math.sin(this.t * 6.8) * 6.5
        : input.mood === 'happy'
        ? Math.sin(this.t * 4.2) * 2.5
        : input.mood === 'angry'
        ? Math.sin(this.t * 18.0) * 1.6
        : Math.sin(this.t * 1.35) * 1.0 + this.hx * 1.8;
    this.bodyRollSpring.step(rollTarget, safeDt);

    if (this.squish > 0.001) {
      this.squish *= Math.pow(0.015, safeDt);
    } else {
      this.squish = 0;
    }

    // 7. Live2D 实时骨骼 <-> 精绘表情整图（happy / angry / sleepy / dragged）丝滑交叉过渡
    const wantedOverlay: PetMood | null =
      input.isDragging || input.mood === 'dragged'
        ? this.poseSprites.has('dragged')
          ? 'dragged'
          : null
        : input.mood !== 'idle' && this.poseSprites.has(input.mood)
        ? input.mood
        : null;

    const blendStep = safeDt / POSE_TRANSITION_SEC;
    if (wantedOverlay !== null) {
      if (this.activeOverlayMood !== wantedOverlay) {
        // 如果之前已经处于另一种精绘表情，直接平滑互切（不经过 idle 闪回）
        if (this.activeOverlayMood !== null && this.overlayBlend > 0.15) {
          this.prevOverlayMood = this.activeOverlayMood;
          this.overlaySwapBlend = 0;
        } else {
          this.prevOverlayMood = null;
          this.overlaySwapBlend = 1;
        }
        this.activeOverlayMood = wantedOverlay;
        this.squish = Math.max(this.squish, 0.36);
      }
      this.overlayBlend = clamp(this.overlayBlend + blendStep, 0, 1);
      if (this.overlaySwapBlend < 1) {
        this.overlaySwapBlend = clamp(this.overlaySwapBlend + blendStep * 1.25, 0, 1);
      }
    } else {
      if (this.overlayBlend > 0) {
        this.overlayBlend = clamp(this.overlayBlend - blendStep, 0, 1);
        if (this.overlayBlend <= 0.001) {
          this.activeOverlayMood = null;
          this.prevOverlayMood = null;
          this.overlaySwapBlend = 1;
        }
      }
    }
  }

  render(ctx: CanvasRenderingContext2D, displaySize: number, input: RigControlInput): void {
    const m = this.manifest;
    if (!m || !this.loaded) return;

    ctx.clearRect(0, 0, displaySize, displaySize);

    const t = this.t;
    const breath = Math.sin(t * (input.mood === 'sleepy' ? 1.5 : 2.35));

    // 反重力轻浮空与情绪律动
    let floatY = 0;
    let bounceX = 0;
    if (input.mood === 'dragged' || input.isDragging) {
      floatY = Math.sin(t * 5.0) * 3.5;
    } else if (input.mood === 'happy') {
      floatY = -Math.abs(Math.sin(t * 4.2)) * 7.5;
    } else if (input.mood === 'angry') {
      bounceX = Math.sin(t * 28.0) * 1.3;
      floatY = -Math.abs(Math.sin(t * 6.2)) * 4.5;
    } else if (input.mood === 'sleepy') {
      floatY = input.floatEnabled ? Math.sin(t * 1.2) * 2.2 + 5 : 6;
    } else {
      floatY = input.floatEnabled ? Math.sin(t * 2.05) * 6.0 - 2 : 0;
    }

    // 底部反重力星空光环
    this.drawGroundAura(ctx, displaySize, floatY, input);

    // 将 rig 画布坐标系等比映射到当前显示画布（居中略偏下，保留头顶呆毛与浮空余量）
    const drawScale = (displaySize * 0.86) / Math.max(m.canvasWidth, m.canvasHeight);
    const originX = (displaySize - m.canvasWidth * drawScale) / 2 + bounceX;
    const originY = displaySize - m.canvasHeight * drawScale - displaySize * 0.055 + floatY;

    const easeOverlay = smoothstep(this.overlayBlend);
    const rigAlpha = 1 - easeOverlay;
    const isDraggedPose =
      this.activeOverlayMood === 'dragged' || input.mood === 'dragged' || input.isDragging;

    // 整体呼吸、果冻弹跳与旋转变换（Live2D 骨骼与复用精绘表情共用同一套物理参数，衔接零违和！）
    const bodyAnchorX = m.canvasWidth * 0.5;
    const bodyAnchorY = isDraggedPose ? m.canvasHeight * 0.16 : m.canvasHeight * 0.94;
    const sqWave = this.squish > 0 ? Math.sin(t * 26) * this.squish * 0.065 : 0;
    // 切换过渡中点加一点微小的弹性缩放（呼吸衔接感）
    const transitionPop = Math.sin(easeOverlay * Math.PI) * 0.025;
    const bodySx = 1 - breath * 0.008 + sqWave + transitionPop;
    const bodySy = 1 + breath * 0.011 - sqWave - transitionPop * 0.6;
    const bodyRot = (this.bodyRollSpring.x * Math.PI) / 180;

    // A. 绘制 Live2D 实时骨骼层（当 rigAlpha > 0.01 时）
    if (rigAlpha > 0.01) {
      if (rigAlpha >= 0.99) {
        ctx.save();
        ctx.translate(originX, originY);
        ctx.scale(drawScale, drawScale);
        ctx.translate(bodyAnchorX, bodyAnchorY);
        ctx.rotate(bodyRot);
        ctx.scale(bodySx, bodySy);
        ctx.translate(-bodyAnchorX, -bodyAnchorY);
        this.renderRigParts(ctx, m, breath, input);
        ctx.restore();
      } else {
        // 过渡帧先离屏合成整个分件骨骼再按整体透明度淡出，避免内部各图层彼此透出重叠接缝
        const bufSize = Math.max(m.canvasWidth, m.canvasHeight);
        if (!this.rigLayerCanvas) {
          this.rigLayerCanvas = document.createElement('canvas');
        }
        if (this.rigLayerCanvas.width !== bufSize || this.rigLayerCanvas.height !== bufSize) {
          this.rigLayerCanvas.width = bufSize;
          this.rigLayerCanvas.height = bufSize;
        }
        const rctx = this.rigLayerCanvas.getContext('2d');
        if (rctx) {
          rctx.clearRect(0, 0, bufSize, bufSize);
          this.renderRigParts(rctx, m, breath, input);

          ctx.save();
          ctx.globalAlpha = rigAlpha;
          ctx.translate(originX, originY);
          ctx.scale(drawScale, drawScale);
          ctx.translate(bodyAnchorX, bodyAnchorY);
          ctx.rotate(bodyRot);
          ctx.scale(bodySx, bodySy);
          ctx.translate(-bodyAnchorX, -bodyAnchorY);
          ctx.drawImage(this.rigLayerCanvas, 0, 0, m.canvasWidth, m.canvasHeight);
          ctx.restore();
        }
      }
    }

    // B. 绘制复用的精绘表情层（同画布同坐标像素级对齐，叠加一致的呼吸/晃动/弹跳物理）
    if (easeOverlay > 0.01 && this.activeOverlayMood) {
      const curPoseImg = this.poseSprites.get(this.activeOverlayMood);
      const prevPoseImg =
        this.prevOverlayMood && this.overlaySwapBlend < 0.99
          ? this.poseSprites.get(this.prevOverlayMood)
          : undefined;

      ctx.save();
      ctx.translate(originX, originY);
      ctx.scale(drawScale, drawScale);
      ctx.translate(bodyAnchorX, bodyAnchorY);
      ctx.rotate(bodyRot);
      ctx.scale(bodySx, bodySy);
      ctx.translate(-bodyAnchorX, -bodyAnchorY);

      if (prevPoseImg) {
        ctx.globalAlpha = easeOverlay * (1 - smoothstep(this.overlaySwapBlend));
        ctx.drawImage(prevPoseImg, 0, 0, m.canvasWidth, m.canvasHeight);
      }
      if (curPoseImg) {
        ctx.globalAlpha = easeOverlay * smoothstep(this.overlaySwapBlend);
        ctx.drawImage(curPoseImg, 0, 0, m.canvasWidth, m.canvasHeight);
      }
      ctx.restore();
    }
  }

  private renderRigParts(
    ctx: CanvasRenderingContext2D,
    m: RigManifest,
    breath: number,
    input: RigControlInput
  ): void {
    const t = this.t;
    // 预计算头部整体参数（绕颈部轴心微歪头 + 伪 3D 斜切 + 摸头微低头）
    const [neckX, neckY] = m.neckPivot;
    const headTiltDeg =
      this.hx * 3.8 +
      (input.isThinking ? 4.5 : 0) +
      (input.mood === 'sleepy' ? -4.5 + Math.sin(t * 1.1) * 1.6 : 0) +
      this.patK * Math.sin(t * 5.2) * 2.5;
    const headTiltRad = (headTiltDeg * Math.PI) / 180;
    const headShearX = this.hx * 0.026;
    const headNodY = -this.hy * 3.5 + this.patK * 4.5 + breath * 1.5;

    let drawnEyeR = false;
    let drawnEyeL = false;
    let drawnMouth = false;

    for (const part of this.orderedParts) {
      const id = part.id;

      // 眼睛四层统一由专用遮罩合成方法绘制，避免拆分绘制错位
      if (id.startsWith('eye_R_')) {
        if (!drawnEyeR) {
          drawnEyeR = true;
          ctx.save();
          this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, 'eye');
          this.drawCompositeEye(ctx, 'R', input);
          ctx.restore();
        }
        continue;
      }
      if (id.startsWith('eye_L_')) {
        if (!drawnEyeL) {
          drawnEyeL = true;
          ctx.save();
          this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, 'eye');
          this.drawCompositeEye(ctx, 'L', input);
          ctx.restore();
        }
        continue;
      }

      // 嘴巴差分统一由口型模块选择绘制
      if (id.startsWith('mouth_')) {
        if (!drawnMouth) {
          drawnMouth = true;
          ctx.save();
          this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, 'mouth');
          this.drawMouth(ctx, input);
          ctx.restore();
        }
        continue;
      }

      // 跳过独立叠加层（由专门逻辑控制显隐）
      if (id === 'blush') {
        if (this.blushK > 0.02) {
          ctx.save();
          this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, 'blush');
          ctx.globalAlpha = clamp(this.blushK, 0, 1);
          this.drawPartRaw(ctx, part);
          ctx.restore();
        }
        continue;
      }
      if (id === 'sweat') {
        if (input.mood === 'angry' || input.mood === 'dragged' || input.isDragging) {
          ctx.save();
          this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, 'blush');
          ctx.globalAlpha = 0.9;
          this.drawPartRaw(ctx, part);
          ctx.restore();
        }
        continue;
      }
      if (part.overlay) {
        continue;
      }

      // 其余基础部件绘制（身体系 vs 头部系 + 各自弹簧物理）
      ctx.save();
      if (part.parent === 'head') {
        this.applyHeadTransform(ctx, neckX, neckY, headTiltRad, headShearX, headNodY, id);
      }

      // 各部件专属局部旋转弹簧
      if (id === 'tail' || id === 'tail_1') {
        this.rotateAroundPivot(ctx, part.pivot, this.tail1Spring.x);
      } else if (id === 'tail_2') {
        const t1 = this.partsById.get('tail_1');
        if (t1) this.rotateAroundPivot(ctx, t1.pivot, this.tail1Spring.x);
        this.rotateAroundPivot(ctx, part.pivot, this.tail2Spring.x * 0.75);
      } else if (id === 'tail_3') {
        const t1 = this.partsById.get('tail_1');
        const t2 = this.partsById.get('tail_2');
        if (t1) this.rotateAroundPivot(ctx, t1.pivot, this.tail1Spring.x);
        if (t2) this.rotateAroundPivot(ctx, t2.pivot, this.tail2Spring.x * 0.75);
        this.rotateAroundPivot(ctx, part.pivot, this.tail3Spring.x * 0.7);
      } else if (id === 'back_hair_R' || id === 'hair_side_R') {
        this.rotateAroundPivot(ctx, part.pivot, this.hairRSpring.x);
      } else if (id === 'back_hair_L' || id === 'hair_side_L') {
        this.rotateAroundPivot(ctx, part.pivot, this.hairLSpring.x);
      } else if (id === 'back_hair' || id === 'back_hair_center') {
        this.rotateAroundPivot(ctx, part.pivot, (this.hairRSpring.x + this.hairLSpring.x) * 0.35);
      } else if (id === 'bangs' || id === 'bangs_front') {
        this.rotateAroundPivot(ctx, part.pivot, this.bangsSpring.x * 0.65);
      } else if (id === 'ahoge') {
        this.rotateAroundPivot(ctx, part.pivot, this.ahogeSpring.x);
      } else if (id === 'ear_R') {
        this.rotateAroundPivot(ctx, part.pivot, this.earRSpring.x);
      } else if (id === 'ear_L') {
        this.rotateAroundPivot(ctx, part.pivot, this.earLSpring.x);
      } else if (id === 'leg_R' && (input.mood === 'dragged' || input.isDragging)) {
        this.rotateAroundPivot(ctx, part.pivot, Math.sin(t * 9.0) * 8.0);
      } else if (id === 'leg_L' && (input.mood === 'dragged' || input.isDragging)) {
        this.rotateAroundPivot(ctx, part.pivot, -Math.sin(t * 9.0) * 8.0);
      }

      this.drawPartRaw(ctx, part);
      ctx.restore();
    }
  }

  private drawGroundAura(
    ctx: CanvasRenderingContext2D,
    size: number,
    floatY: number,
    input: RigControlInput
  ): void {
    const auraAlpha = input.mood === 'sleepy' ? 0.18 : 0.34;
    const auraRx = input.mood === 'sleepy' ? 74 : 62 - floatY * 0.65;
    const auraY = size - 14;
    const grad = ctx.createRadialGradient(size / 2, auraY, 4, size / 2, auraY, Math.max(24, auraRx));
    if (input.mood === 'angry') {
      grad.addColorStop(0, `rgba(255, 118, 168, ${auraAlpha})`);
      grad.addColorStop(1, 'rgba(255, 118, 168, 0)');
    } else if (input.isThinking) {
      grad.addColorStop(0, 'rgba(246, 201, 106, 0.42)');
      grad.addColorStop(0.55, 'rgba(139, 124, 255, 0.24)');
      grad.addColorStop(1, 'rgba(139, 124, 255, 0)');
    } else {
      grad.addColorStop(0, `rgba(147, 130, 255, ${auraAlpha})`);
      grad.addColorStop(1, 'rgba(147, 130, 255, 0)');
    }
    ctx.save();
    ctx.translate(size / 2, auraY);
    ctx.scale(1, 0.26);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(24, auraRx), 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    if (input.isThinking) {
      ctx.save();
      ctx.translate(size / 2, size / 2 + floatY);
      ctx.rotate(this.t * 1.4);
      ctx.strokeStyle = 'rgba(246, 201, 106, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 9]);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private applyHeadTransform(
    ctx: CanvasRenderingContext2D,
    neckX: number,
    neckY: number,
    tiltRad: number,
    shearX: number,
    nodY: number,
    depthKey: string
  ): void {
    const dx = (DEPTH_X[depthKey] ?? 0) * this.hx;
    const dy = -(DEPTH_Y[depthKey] ?? 0) * this.hy;

    ctx.translate(neckX + dx, neckY + nodY + dy);
    ctx.rotate(tiltRad);
    // 轻微水平斜切模拟头部左右转向的伪 3D 立体感
    ctx.transform(1, 0, shearX, 1, 0, 0);
    ctx.translate(-neckX, -neckY);
  }

  private rotateAroundPivot(ctx: CanvasRenderingContext2D, pivot: [number, number], deg: number): void {
    if (Math.abs(deg) < 0.001) return;
    ctx.translate(pivot[0], pivot[1]);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.translate(-pivot[0], -pivot[1]);
  }

  private drawPartRaw(ctx: CanvasRenderingContext2D, part: RigPartDef): void {
    const tex = this.textures.get(part.id);
    if (!tex) return;
    const { x, y, w, h } = part.bounds;
    ctx.drawImage(tex, x, y, w, h);
  }

  /**
   * 合成单只眼睛：
   * 1. 在离屏小画布中先绘眼白，再以 source-atop 裁剪绘制随视线偏移的紫/金虹膜；
   * 2. 根据当前眼睑开合度（眨眼 × 表情）平滑压低上眼睑裁切并过渡到闭眼弧线；
   * 3. 开心或摸头时淡入 ^^ 弯月笑眼。
   */
  private drawCompositeEye(ctx: CanvasRenderingContext2D, side: 'R' | 'L', input: RigControlInput): void {
    const sclera = this.partsById.get(`eye_${side}_sclera`);
    const iris = this.partsById.get(`eye_${side}_iris`);
    const lash = this.partsById.get(`eye_${side}_lashes_upper`);
    const closed = this.partsById.get(`eye_${side}_closed`);
    const happy = this.partsById.get(`eye_${side}_happy`);

    if (this.happyEyeK > 0.72 && happy) {
      ctx.save();
      ctx.globalAlpha = clamp((this.happyEyeK - 0.5) * 2, 0, 1);
      this.drawPartRaw(ctx, happy);
      ctx.restore();
      return;
    }

    const openness = clamp(this.lidOpen * this.blinkOpen * (1 - this.happyEyeK * 0.85), 0, 1);

    if (openness < 0.14 && closed) {
      this.drawPartRaw(ctx, closed);
      return;
    }

    if (sclera && iris) {
      const ex = sclera.bounds.x - 4;
      const ey = sclera.bounds.y - 4;
      const ew = Math.max(8, Math.ceil(sclera.bounds.w + 8));
      const eh = Math.max(8, Math.ceil(sclera.bounds.h + 8));

      let scratch = this.eyeScratch[side];
      if (!scratch) {
        const c = document.createElement('canvas');
        const cctx = c.getContext('2d');
        if (cctx) {
          scratch = { canvas: c, ctx: cctx };
          this.eyeScratch[side] = scratch;
        }
      }

      if (scratch) {
        if (scratch.canvas.width !== ew || scratch.canvas.height !== eh) {
          scratch.canvas.width = ew;
          scratch.canvas.height = eh;
        }
        const ectx = scratch.ctx;
        ectx.clearRect(0, 0, ew, eh);
        ectx.globalCompositeOperation = 'source-over';

        const scleraTex = this.textures.get(sclera.id);
        const irisTex = this.textures.get(iris.id);
        if (scleraTex && irisTex) {
          // 绘制眼白基底
          ectx.drawImage(
            scleraTex,
            sclera.bounds.x - ex,
            sclera.bounds.y - ey,
            sclera.bounds.w,
            sclera.bounds.h
          );

          // 虹膜仅在眼白范围内绘制（绝不穿出眼眶！）
          ectx.globalCompositeOperation = 'source-atop';
          const ox = this.gx * (sclera.bounds.w * 0.2);
          const oy = -this.gy * (sclera.bounds.h * 0.22);
          const irisScale = input.mood === 'dragged' || input.isDragging ? 0.88 : 1.0;
          const iw = iris.bounds.w * irisScale;
          const ih = iris.bounds.h * irisScale;
          const ix = iris.bounds.x + (iris.bounds.w - iw) / 2 + ox - ex;
          const iy = iris.bounds.y + (iris.bounds.h - ih) / 2 + oy - ey;
          ectx.drawImage(irisTex, ix, iy, iw, ih);

          // 根据眼睑开合度从上往下柔和遮罩裁切眼球
          if (openness < 0.98) {
            const cutTop = (1 - openness) * sclera.bounds.h * 0.88;
            ectx.globalCompositeOperation = 'destination-in';
            ectx.fillStyle = '#000';
            ectx.fillRect(0, (sclera.bounds.y - ey) + cutTop, ew, eh);
          }

          ectx.globalCompositeOperation = 'source-over';
          ctx.drawImage(scratch.canvas, ex, ey, ew, eh);
        }
      }
    }

    // 上睫毛随眼睑开合下移并平滑过渡到闭眼弧线
    if (lash) {
      const dropY = sclera ? (1 - openness) * sclera.bounds.h * 0.56 : 0;
      ctx.save();
      ctx.translate(0, dropY);
      ctx.globalAlpha = clamp(openness * 1.4, 0, 1);
      this.drawPartRaw(ctx, lash);
      ctx.restore();
    }
    if (closed && openness < 0.45) {
      ctx.save();
      ctx.globalAlpha = clamp((0.45 - openness) / 0.35, 0, 1);
      this.drawPartRaw(ctx, closed);
      ctx.restore();
    }
  }

  private drawMouth(ctx: CanvasRenderingContext2D, input: RigControlInput): void {
    // 1. 说话中：优先支持 v2 五元音口型，否则用 mouth_open / mouth_closed 交替缩放
    if (this.mouthOpenK > 0.18) {
      const visemeId = VISEME_IDS[this.activeVisemeIdx];
      const visemePart = this.partsById.get(visemeId) ?? this.partsById.get('mouth_open');
      if (visemePart) {
        ctx.save();
        const [px, py] = visemePart.pivot;
        ctx.translate(px, py);
        ctx.scale(0.9 + this.mouthOpenK * 0.18, 0.55 + this.mouthOpenK * 0.55);
        ctx.translate(-px, -py);
        this.drawPartRaw(ctx, visemePart);
        ctx.restore();
        return;
      }
    }

    // 2. 情绪静态口型
    let chosen: RigPartDef | undefined;
    if (input.mood === 'happy' || input.isPatting) {
      chosen = this.partsById.get('mouth_happy') ?? this.partsById.get('mouth_open');
    } else if (input.mood === 'angry' || input.isThinking) {
      chosen = this.partsById.get('mouth_pout');
    } else if (input.mood === 'dragged' || input.isDragging) {
      chosen = this.partsById.get('mouth_o') ?? this.partsById.get('mouth_open');
    }

    const fallback = chosen ?? this.partsById.get('mouth_closed');
    if (fallback) {
      this.drawPartRaw(ctx, fallback);
    }
  }
}
