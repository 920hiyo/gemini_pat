import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { PetMood, PetRendererProps } from '../types/pet';
import type { SpriteRendererHandle } from './SpriteRenderer';
import { SpriteRenderer } from './SpriteRenderer';
import { Live2DRigEngine } from '../rig/RigEngine';

export interface Live2DRigRendererProps extends PetRendererProps {
  /** 归一化全局视线目标 (-1..1, -1..1) */
  gazeRef: React.MutableRefObject<{ x: number; y: number }>;
  isTalking: boolean;
  eyeFollowEnabled: boolean;
  onContinuousPat?: () => void;
}

const CANVAS_SIZE = 280;

export const Live2DRigRenderer = React.forwardRef<SpriteRendererHandle, Live2DRigRendererProps>(
  function Live2DRigRenderer(
    {
      mood,
      scale,
      floatEnabled,
      isDragging,
      isThinking,
      isTalking,
      eyeFollowEnabled,
      gazeRef,
      onContinuousPat,
      onPointerDown,
      onClick,
      onDoubleClick,
      onContextMenu,
      canvasRef,
    },
    ref
  ) {
    const engineRef = useRef<Live2DRigEngine | null>(null);
    const fallbackRef = useRef<SpriteRendererHandle>(null);
    const [rigReady, setRigReady] = useState(false);
    const [rigFailed, setRigFailed] = useState(false);

    // 轻量离屏 Alpha 采样画布（用于像素级透明鼠标穿透）
    const hitMaskRef = useRef<{ w: number; h: number; data: Uint8ClampedArray } | null>(null);
    const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const lastHitSyncRef = useRef<number>(0);

    // 连续摸头状态追踪（按住或在头顶来回蹭）
    const isPattingRef = useRef<boolean>(false);
    const patFadeTimerRef = useRef<number | null>(null);
    const lastPatHeartRef = useRef<number>(0);

    const propsRef = useRef<{
      mood: PetMood;
      floatEnabled: boolean;
      isDragging: boolean;
      isThinking: boolean;
      isTalking: boolean;
      eyeFollowEnabled: boolean;
    }>({ mood, floatEnabled, isDragging, isThinking, isTalking, eyeFollowEnabled });

    propsRef.current = {
      mood,
      floatEnabled,
      isDragging,
      isThinking,
      isTalking,
      eyeFollowEnabled,
    };

    useEffect(() => {
      let cancelled = false;
      const engine = new Live2DRigEngine();
      engineRef.current = engine;
      void engine.load('/rig/gemini_v1').then((ok) => {
        if (cancelled) return;
        if (ok) {
          setRigReady(true);
        } else {
          setRigFailed(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        isPixelOpaque(normX: number, normY: number): boolean {
          if (rigFailed && fallbackRef.current) {
            return fallbackRef.current.isPixelOpaque(normX, normY);
          }
          const mask = hitMaskRef.current;
          if (!mask) return true;
          const x = Math.min(mask.w - 1, Math.max(0, Math.floor(normX * mask.w)));
          const y = Math.min(mask.h - 1, Math.max(0, Math.floor(normY * mask.h)));
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const sx = Math.min(mask.w - 1, Math.max(0, x + dx));
              const sy = Math.min(mask.h - 1, Math.max(0, y + dy));
              if (mask.data[(sy * mask.w + sx) * 4 + 3] > 20) return true;
            }
          }
          return false;
        },
        triggerSquish(strength = 0.55) {
          engineRef.current?.triggerSquish(strength);
          fallbackRef.current?.triggerSquish(strength);
        },
      }),
      [rigFailed]
    );

    useEffect(() => {
      if (!rigReady) return;

      let rafId = 0;
      let lastTs = performance.now();

      const loop = (now: number) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;

        const engine = engineRef.current;
        const canvas = canvasRef.current;
        if (engine && engine.isReady() && canvas) {
          const dpr = window.devicePixelRatio || 1;
          const targetW = Math.round(CANVAS_SIZE * dpr);
          const targetH = Math.round(CANVAS_SIZE * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            const p = propsRef.current;
            const input = {
              gazeX: gazeRef.current.x,
              gazeY: gazeRef.current.y,
              mood: p.mood,
              isDragging: p.isDragging,
              isThinking: p.isThinking,
              isTalking: p.isTalking,
              isPatting: isPattingRef.current,
              floatEnabled: p.floatEnabled,
              eyeFollowEnabled: p.eyeFollowEnabled,
            };

            engine.step(dt, input);
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            engine.render(ctx, CANVAS_SIZE, input);
            ctx.restore();

            // 每 140ms 同步一次 96x96 穿透命中遮罩，兼顾精准与低 CPU
            if (now - lastHitSyncRef.current > 140) {
              lastHitSyncRef.current = now;
              let hc = hitCanvasRef.current;
              if (!hc) {
                hc = document.createElement('canvas');
                hc.width = 96;
                hc.height = 96;
                hitCanvasRef.current = hc;
              }
              const hctx = hc.getContext('2d', { willReadFrequently: true });
              if (hctx) {
                hctx.clearRect(0, 0, 96, 96);
                hctx.drawImage(canvas, 0, 0, 96, 96);
                const imgData = hctx.getImageData(0, 0, 96, 96);
                hitMaskRef.current = { w: 96, h: 96, data: imgData.data };
              }
            }
          }
        }

        rafId = window.requestAnimationFrame(loop);
      };

      rafId = window.requestAnimationFrame(loop);
      return () => {
        window.cancelAnimationFrame(rafId);
        if (patFadeTimerRef.current !== null) {
          window.clearTimeout(patFadeTimerRef.current);
        }
      };
    }, [rigReady, canvasRef, gazeRef]);

    // 鼠标在头顶轻轻来回滑动即触发“连续摸头蹭蹭”（压耳 + 眯眼笑 + 冒爱心）
    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (isDragging) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      if (relX > 0.24 && relX < 0.76 && relY > 0.08 && relY < 0.36 && Math.hypot(e.movementX, e.movementY) > 1.8) {
        isPattingRef.current = true;
        if (patFadeTimerRef.current !== null) {
          window.clearTimeout(patFadeTimerRef.current);
        }
        patFadeTimerRef.current = window.setTimeout(() => {
          isPattingRef.current = false;
        }, 420);

        const now = performance.now();
        if (now - lastPatHeartRef.current > 650) {
          lastPatHeartRef.current = now;
          onContinuousPat?.();
        }
      }
    };

    if (rigFailed) {
      return (
        <SpriteRenderer
          ref={fallbackRef}
          canvasRef={canvasRef}
          mood={mood}
          scale={scale}
          floatEnabled={floatEnabled}
          isDragging={isDragging}
          isThinking={isThinking}
          onPointerDown={onPointerDown}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        />
      );
    }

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
          onPointerMove={handlePointerMove}
          onPointerLeave={() => {
            isPattingRef.current = false;
          }}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        />
      </div>
    );
  }
);
