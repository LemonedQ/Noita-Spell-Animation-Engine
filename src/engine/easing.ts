import type { EasingName } from '../types/index.js';

export function applyEasing(t: number, name: EasingName = 'easeOutCubic'): number {
  const x = Math.max(0, Math.min(1, t));
  switch (name) {
    case 'linear':
      return x;
    case 'easeOutQuad':
      return 1 - (1 - x) * (1 - x);
    case 'easeOutCubic':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'easeOutBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    case 'easeInOutSine':
      return -(Math.cos(Math.PI * x) - 1) / 2;
    default:
      return x;
  }
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
