import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.restoreAllMocks(); });

describe('getSupabaseConfigError', () => {
  it('shows a player a plain sentence, never the names of environment variables, and tells developers in the console', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    vi.resetModules();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { getSupabaseConfigError } = await import('./supabase');
    const text = getSupabaseConfigError();
    expect(text).toBe('Sign-in is unavailable right now.');
    expect(text).not.toMatch(/VITE_|supabase/i);
    expect(warn.mock.calls.flat().join(' ')).toContain('VITE_SUPABASE_URL');
    getSupabaseConfigError();
    getSupabaseConfigError();
    expect(warn, 'warns once, not on every render').toHaveBeenCalledTimes(1);
  });
});
