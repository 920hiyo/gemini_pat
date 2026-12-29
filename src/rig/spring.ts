/**
 * 一维阻尼弹簧（半隐式欧拉积分），参考 DesktopGeminiGirl 的 Spring 设计。
 * 用于驱动头发、猫耳、呆毛、大猫尾与裙摆的自然滞后回弹物理。
 */
export class Spring1D {
  x = 0;
  v = 0;

  constructor(
    public k: number,
    public c: number
  ) {}

  step(target: number, dt: number, force = 0): number {
    const clampedDt = Math.min(0.033, Math.max(0.001, dt));
    const a = this.k * (target - this.x) - this.c * this.v + force;
    this.v += a * clampedDt;
    this.x += this.v * clampedDt;
    return this.x;
  }

  impulse(dv: number): void {
    this.v += dv;
  }
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
