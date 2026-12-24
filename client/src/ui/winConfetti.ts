import confetti from 'canvas-confetti';
import { prefersReducedMotion } from './motion';

/** One win burst on the given canvas. Under Reduce Motion nothing fires (the result still reads as a win by copy and colour). */
export function burstWinConfetti(canvas: HTMLCanvasElement, options: confetti.Options): boolean {
  if (prefersReducedMotion()) return false;
  const fire = confetti.create(canvas, { resize: true, useWorker: true, disableForReducedMotion: true });
  fire(options);
  return true;
}
