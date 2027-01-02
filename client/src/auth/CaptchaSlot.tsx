import { useEffect, useRef } from 'react';
import { addCaptchaHost } from './captcha';

/** Where the bot check appears inside a form. Empty (and takes no room) unless a check is running. */
export function CaptchaSlot() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? addCaptchaHost(ref.current) : undefined), []);
  return <div ref={ref} className="rh-captcha-slot" />;
}
