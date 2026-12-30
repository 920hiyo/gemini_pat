import React, { useEffect, useImperativeHandle, useRef } from 'react';
import type { PetMood, PetRendererProps } from '../types/pet';

const MOOD_SPRITES: Record<PetMood, string> = {
  idle: '/sprites/idle.png',
  happy: '/sprites/happy.png',
  angry: '/sprites/angry.png',
  sleepy: '/sprites/sleepy.png',
  dragged: '/sprites/dragged.png',
};

export interface SpriteRendererHandle {
  /** 检查归一化坐标 (0..1, 0..1) 处是否为角色不透明像素（用于动态鼠标穿透） */
  isPixelOpaque: (normX: number, normY: number) => boolean;
  /** 触发一次弹性按压反馈（摸头/点击/着陆） */
  triggerSquish: (strength?: number) => void;
}

const CANVAS_SIZE = 280;

export const SpriteRenderer = React.forwardRef<SpriteRendererHandle, PetRendererProps>(
  function SpriteRenderer(
    {
      mood,
      scale,
      floatEnabled,
      isDragging,
      isThinking,
      onPointerDown,
      onClick,
      onDoubleClick,
      onContextMenu,
      canvasRef,
    },
    ref
  ) {
    const imagesRef = useRef<Partial<Record<PetMood, HTMLImageElement>>>({});
    const alphaMasksRef = useRef<Partial<Record<PetMood, { w: number; h: number; data: Uint8ClampedArray }>>>({});
    const currentMoodRef = useRef<PetMood>(mood);
    const prevMoodRef = useRef<PetMood>(mood);
    const fadeProgressRef = useRef<number>(1);
    const squishRef = useRef<number>(0);
    const floatEnabledRef = useRef<boolean>(floatEnabled);
    const isDraggingRef = useRef<boolean>(isDragging);
    const isThinkingRef = useRef<boolean>(isThinking);

    floatEnabledRef.current = floatEnabled;
    isDraggingRef.current = isDragging;
    isThinkingRef.current = isThinking;

    useEffect(() => {
      if (mood !== currentMoodRef.current) {
        prevMoodRef.current = currentMoodRef.current;
        currentMoodRef.current = mood;
        fadeProgressRef.current = 0;
        squishRef.current = Math.max(squishRef.current, 0.25);
      }
    }, [mood]);

    // 预加载全部 5 套立绘并建立低分辨率 Alpha 命中遮罩
    useEffect(() => {
      let cancelled = false;
      (Object.keys(MOOD_SPRITES) as PetMood[]).forEach((key) => {
        const img = new Image();
        img.src = MOOD_SPRITES[key];
        img.onload = () => {
          if (cancelled) return;
          imagesRef.current[key] = img;
          const off = document.createElement('canvas');
          const maskSize = 128;
          off.width = maskSize;
          off.height = maskSize;
          const ctx = off.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(img, 0, 0, maskSize, maskSize);
            const imgData = ctx.getImageData(0, 0, maskSize, maskSize);
            alphaMasksRef.current[key] = {
              w: maskSize,
              h: maskSize,
              data: imgData.data,
            };
          }
        };
      });
      return () => {
        cancelled = true;
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        isPixelOpaque(normX: number, normY: number): boolean {
          const mask = alphaMasksRef.current[currentMoodRef.current];
          if (!mask) return true;
          const x = Math.min(mask.w - 1, Math.max(0, Math.floor(normX * mask.w)));
          const y = Math.min(mask.h - 1, Math.max(0, Math.floor(normY * mask.h)));
          // 采样 3x3 邻域，避免细发丝/蝴蝶结边缘太难选中
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const sx = Math.min(mask.w - 1, Math.max(0, x + dx));
              const sy = Math.min(mask.h - 1, Math.max(0, y + dy));
              const alpha = mask.data[(sy * mask.w + sx) * 4 + 3];
              if (alpha > 20) return true;
            }
          }
          return false;
        },
        triggerSquish(strength = 0.55) {
          squishRef.current = Math.min(1.0, Math.max(squishRef.current, strength));
        },
      }),
      []
    );

    // 60FPS 程序动效循环（反重力漂浮 + 呼吸 + 心情律动 + 切换淡入淡出）
    useEffect(() => {
      let rafId = 0;
      let lastTs = performance.now();

      const draw = (now: number) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;

        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = window.devicePixelRatio || 1;
          const targetW = Math.round(CANVAS_SIZE * dpr);
          const targetH = Math.round(CANVAS_SIZE * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

            const t = now / 1000;
            const activeMood = currentMoodRef.current;

            if (fadeProgressRef.current < 1) {
              fadeProgressRef.current = Math.min(1, fadeProgressRef.current + dt * 7.5);
            }
            if (squishRef.current > 0.001) {
              squishRef.current *= Math.pow(0.015, dt);
            } else {
              squishRef.current = 0;
            }

            // 按心情计算反重力悬浮、摇摆、呼吸缩放
            let offsetY = 0;
            let offsetX = 0;
            let rot = 0;
            let sx = 1;
            let sy = 1;

            if (activeMood === 'dragged' || isDraggingRef.current) {
              rot = Math.sin(t * 7.5) * 0.085;
              offsetY = Math.sin(t * 5.0) * 3.5;
              sy = 1.03;
              sx = 0.97;
            } else if (activeMood === 'angry') {
              offsetX = Math.sin(t * 28.0) * 1.4;
              offsetY = -Math.abs(Math.sin(t * 6.5)) * 5.0;
              rot = Math.sin(t * 14.0) * 0.025;
              sy = 1 + Math.sin(t * 9.0) * 0.022;
              sx = 1 - Math.sin(t * 9.0) * 0.018;
            } else if (activeMood === 'happy') {
              offsetY = -Math.abs(Math.sin(t * 4.2)) * 8.0;
              rot = Math.sin(t * 3.4) * 0.035;
              sy = 1 + Math.sin(t * 4.2) * 0.025;
              sx = 1 - Math.sin(t * 4.2) * 0.02;
            } else if (activeMood === 'sleepy') {
              offsetY = floatEnabledRef.current ? Math.sin(t * 1.2) * 2.5 + 8 : 10;
              sy = 1 + Math.sin(t * 1.6) * 0.022;
              sx = 1 - Math.sin(t * 1.6) * 0.016;
            } else {
              // idle：反重力轻柔悬浮 + 舒缓呼吸
              offsetY = floatEnabledRef.current ? Math.sin(t * 2.1) * 6.5 - 2 : 0;
              rot = Math.sin(t * 1.35) * 0.018;
              sy = 1 + Math.sin(t * 2.4) * 0.015;
              sx = 1 - Math.sin(t * 2.4) * 0.012;
            }

            // 点击/切换时的 Q 弹果冻形变
            const sq = squishRef.current;
            if (sq > 0) {
              const wave = Math.sin(t * 26) * sq * 0.09;
              sx += wave;
              sy -= wave;
            }

            // 绘制反重力星空光环底影
            const auraAlpha = activeMood === 'sleepy' ? 0.18 : 0.34;
            const auraRadiusX = activeMood === 'sleepy' ? 76 : 62 - offsetY * 0.7;
            const auraY = CANVAS_SIZE - 16;
            const grad = ctx.createRadialGradient(
              CANVAS_SIZE / 2,
              auraY,
              4,
              CANVAS_SIZE / 2,
              auraY,
              Math.max(24, auraRadiusX)
            );
            if (activeMood === 'angry') {
              grad.addColorStop(0, `rgba(255, 118, 168, ${auraAlpha})`);
              grad.addColorStop(1, 'rgba(255, 118, 168, 0)');
            } else if (isThinkingRef.current) {
              grad.addColorStop(0, 'rgba(246, 201, 106, 0.42)');
              grad.addColorStop(0.55, 'rgba(139, 124, 255, 0.25)');
              grad.addColorStop(1, 'rgba(139, 124, 255, 0)');
            } else {
              grad.addColorStop(0, `rgba(147, 130, 255, ${auraAlpha})`);
              grad.addColorStop(1, 'rgba(147, 130, 255, 0)');
            }
            ctx.save();
            ctx.translate(CANVAS_SIZE / 2, auraY);
            ctx.scale(1, 0.26);
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(24, auraRadiusX), 0, Math.PI * 2);
            ctx.fillStyle = grad;
            ctx.fill();
            ctx.restore();

            // Antigravity 思考中旋转星环
            if (isThinkingRef.current) {
              ctx.save();
              ctx.translate(CANVAS_SIZE / 2, CANVAS_SIZE / 2 + offsetY);
              ctx.rotate(t * 1.4);
              ctx.strokeStyle = 'rgba(246, 201, 106, 0.45)';
              ctx.lineWidth = 1.6;
              ctx.setLineDash([7, 9]);
              ctx.beginPath();
              ctx.arc(0, 0, 106, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }

            // 以角色脚底（站立）或衣领（被拎起）为旋转锚点绘制立绘，保持上下位置一致无跳动
            const pivotX = CANVAS_SIZE / 2 + offsetX;
            const isDraggedPose = activeMood === 'dragged' || isDraggingRef.current;
            const pivotY = isDraggedPose ? 56 + offsetY : CANVAS_SIZE - 22 + offsetY;
            const drawSize = 232;

            ctx.save();
            ctx.translate(pivotX, pivotY);
            ctx.rotate(rot);
            ctx.scale(sx, sy);

            const drawX = -drawSize / 2;
            const drawY = isDraggedPose ? -22 : -drawSize + 8;

            const prevImg = imagesRef.current[prevMoodRef.current];
            const curImg = imagesRef.current[activeMood];

            if (fadeProgressRef.current < 1 && prevImg && prevMoodRef.current !== activeMood) {
              ctx.globalAlpha = 1 - fadeProgressRef.current;
              ctx.drawImage(prevImg, drawX, drawY, drawSize, drawSize);
            }
            if (curImg) {
              ctx.globalAlpha = fadeProgressRef.current;
              ctx.drawImage(curImg, drawX, drawY, drawSize, drawSize);
            }

            ctx.restore();
            ctx.restore();
          }
        }

        rafId = window.requestAnimationFrame(draw);
      };

      rafId = window.requestAnimationFrame(draw);
      return () => window.cancelAnimationFrame(rafId);
    }, [canvasRef]);

    const displayPx = Math.round(CANVAS_SIZE * scale);

    return (
      <div
        className="pet-sprite-wrap"
        data-pet-stage="true"
        style={{ width: displayPx, height: displayPx }}
      >
        <canvas
          ref={canvasRef}
          className="pet-canvas"
          style={{ width: displayPx, height: displayPx }}
          onPointerDown={onPointerDown}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        />
      </div>
    );
  }
);
