import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountUprightFrame, shouldFrame } from './frame';

function fakeWindow({ touch = true, short = 390, framed = false, native = false } = {}) {
  const win = {
    matchMedia: () => ({ matches: touch }),
    screen: { width: short, height: 844 },
    Capacitor: { isNativePlatform: () => native },
  } as unknown as { top: unknown };
  win.top = framed ? {} : win;
  return win as unknown as Window;
}

describe('phone website held upright', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  it('frames only a top-level phone browser', () => {
    expect(shouldFrame(fakeWindow())).toBe(true);
    expect(shouldFrame(fakeWindow({ touch: false }))).toBe(false); // desktop
    expect(shouldFrame(fakeWindow({ short: 768 }))).toBe(false); // tablet
    expect(shouldFrame(fakeWindow({ framed: true }))).toBe(false); // the app inside the frame
    expect(shouldFrame(fakeWindow({ native: true }))).toBe(false); // the installed app
  });

  it('turns one frame of the same address by 90 degrees in portrait', () => {
    mountUprightFrame('/journey?x=1#h', () => {});
    const frames = document.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0].getAttribute('src')).toBe('/journey?x=1#h');
    expect(document.head.textContent).toMatch(/orientation:portrait[^]*rotate\(90deg\)/);
  });

  it('falls back to the plain app when the frame is refused', () => {
    const fallback = vi.fn();
    mountUprightFrame('/', fallback);
    const frame = document.querySelector('iframe')!;
    Object.defineProperty(frame, 'contentDocument', { value: null });
    frame.dispatchEvent(new Event('load'));
    expect(fallback).toHaveBeenCalledOnce();
    expect(document.querySelector('iframe')).toBeNull();
  });
});
