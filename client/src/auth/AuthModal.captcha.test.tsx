// @vitest-environment jsdom
// A challenge the player has to click can take longer than the form's 16 s request timeout; the timeout must not fire while it is on screen.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AuthModal from './AuthModal';
import { resetCaptchaForTests, setCaptchaBusyForTests } from './captcha';

afterEach(() => { vi.useRealTimers(); resetCaptchaForTests(); });

describe('AuthModal while a bot check is on screen', () => {
  it('does not time out, and counts again once the check is done', async () => {
    vi.useFakeTimers({ now: new Date('2099-01-01T00:00:00Z') });
    const never = () => new Promise<{ error: string | null }>(() => {});
    render(<AuthModal open onClose={() => {}} onSignIn={never} onSignUp={never} onResetPassword={never} supabaseEnabled supabaseConfigError={null} />);
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'a@b.test' } });
    fireEvent.change(screen.getByPlaceholderText('Minimum 6 characters'), { target: { value: 'secret1' } });
    act(() => setCaptchaBusyForTests(true));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByText(/timed out/i)).toBeNull();
    act(() => setCaptchaBusyForTests(false));
    await act(() => vi.advanceTimersByTimeAsync(17_000));
    expect(screen.getByText(/timed out/i)).toBeTruthy();
  });
});
