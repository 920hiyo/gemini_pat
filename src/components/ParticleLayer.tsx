import React, { useEffect, useImperativeHandle, useRef } from 'react';
import type { PetMood } from '../types/pet';

export type ParticleKind = 'star' | 'heart' | 'anger' | 'zzz';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: ParticleKind;
  color: string;
}

export interface ParticleLayerHandle {
  burst: (kind: ParticleKind, count?: number) => void;
}

interface ParticleLayerProps {
  mood: PetMood;
  isThinking: boolean;
  size: number;
}

export const ParticleLayer = React.forwardRef<ParticleLayerHandle, ParticleLayerProps>(
  function ParticleLayer({ mood, isThinking, size }, ref) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const particlesRef = useRef<Particle[]>([]);
    const moodRef = useRef<PetMood>(mood);
    const thinkingRef = useRef<boolean>(isThinking);

    moodRef.current = mood;
    thinkingRef.current = isThinking;

    const spawn = (kind: ParticleKind, count = 1) => {
      const palette: Record<ParticleKind, string[]> = {
        star: ['#f6c96a', '#b6a4ff', '#8bc5ff'],
        heart: ['#ff8fc3', '#ffb3d9', '#f6c96a'],
        anger: ['#ff6b8b', '#ffb86c'],
        zzz: ['#b9b3ff', '#9ec5ff'],
      };
      for (let i = 0; i < count; i++) {
        const colors = palette[kind];
        particlesRef.current.push({
          x: size * (0.3 + Math.random() * 0.4),
          y: size * (kind === 'zzz' ? 0.35 : 0.25 + Math.random() * 0.35),
          vx: (Math.random() - 0.5) * (kind === 'anger' ? 58 : 26),
          vy: -(22 + Math.random() * 34),
          life: 0,
          maxLife: kind === 'zzz' ? 2.1 : 1.1 + Math.random() * 0.7,
          size: kind === 'star' ? 9 + Math.random() * 6 : 12 + Math.random() * 6,
          kind,
          color: colors[Math.floor(Math.random() * colors.length)],
        });
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        burst(kind: ParticleKind, count = 6) {
          spawn(kind, count);
        },
      }),
      [size]
    );

    useEffect(() => {
      let rafId = 0;
      let lastTs = performance.now();
      let ambientTimer = 0;

      const render = (now: number) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        ambientTimer += dt;

        // 环境氛围粒子：星芒 / 犯困 Zzz / 思考加速星尘
        const interval = thinkingRef.current ? 0.32 : moodRef.current === 'sleepy' ? 1.15 : 1.4;
        if (ambientTimer >= interval) {
          ambientTimer = 0;
          if (moodRef.current === 'sleepy') {
            spawn('zzz', 1);
          } else if (moodRef.current === 'happy') {
            spawn(Math.random() > 0.5 ? 'heart' : 'star', 1);
          } else {
            spawn('star', 1);
          }
        }

        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = window.devicePixelRatio || 1;
          const tw = Math.round(size * dpr);
          const th = Math.round(size * dpr);
          if (canvas.width !== tw || canvas.height !== th) {
            canvas.width = tw;
            canvas.height = th;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, size, size);

            const next: Particle[] = [];
            for (const p of particlesRef.current) {
              p.life += dt;
              if (p.life >= p.maxLife) continue;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.vy *= 0.985;

              const progress = p.life / p.maxLife;
              const alpha = progress < 0.2 ? progress / 0.2 : 1 - (progress - 0.2) / 0.8;

              ctx.save();
              ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
              ctx.fillStyle = p.color;
              ctx.font = `700 ${Math.round(p.size)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';

              const glyph =
                p.kind === 'star'
                  ? '✦'
                  : p.kind === 'heart'
                  ? '♡'
                  : p.kind === 'anger'
                  ? '💢'
                  : 'Z';
              ctx.fillText(glyph, p.x, p.y);
              ctx.restore();

              next.push(p);
            }
            particlesRef.current = next;
            ctx.restore();
          }
        }

        rafId = window.requestAnimationFrame(render);
      };

      rafId = window.requestAnimationFrame(render);
      return () => window.cancelAnimationFrame(rafId);
    }, [size]);

    return (
      <canvas
        ref={canvasRef}
        className="particle-canvas"
        style={{ width: size, height: size }}
      />
    );
  }
);
