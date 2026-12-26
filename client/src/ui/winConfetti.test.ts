// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const { fire, create } = vi.hoisted(() => {
  const fire = vi.fn();
  return { fire, create: vi.fn(() => fire) };
});
vi.mock('canvas-confetti', () => ({ default: { create } }));

import { burstWinConfetti } from './winConfetti';

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('burstWinConfetti', () => {
  it('bursts when motion is allowed, asking the library to honour Reduce Motion too', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(burstWinConfetti(document.createElement('canvas'), { particleCount: 5 })).toBe(true);
    expect(create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ disableForReducedMotion: true }));
    expect(fire).toHaveBeenCalledWith({ particleCount: 5 });
  });

  it('fires nothing under Reduce Motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(burstWinConfetti(document.createElement('canvas'), { particleCount: 5 })).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});
