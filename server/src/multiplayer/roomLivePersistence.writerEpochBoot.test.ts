import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseFetch } from '../supabaseUtils';
import {
  configureLiveRoomPersistence,
  getLiveRoomWriterEpoch,
  getLiveRoomWriterEpochStatus,
  resetLiveRoomPersistenceForTests,
  settleLiveRoomWriterEpoch,
  WRITER_EPOCH_BOOT_BACKOFF_MS,
} from './roomLivePersistence';

vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

const rpcCalls = () => vi.mocked(supabaseFetch).mock.calls.filter(([path]) => String(path).includes('next_room_writer_epoch'));
const TOTAL_BACKOFF_MS = WRITER_EPOCH_BOOT_BACKOFF_MS.reduce((a, b) => a + b, 0);

describe('writer epoch allocation at boot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetLiveRoomPersistenceForTests();
    vi.mocked(supabaseFetch).mockReset();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('retries a transient failure with backoff while the boot promise is pending, and ends with a real epoch', async () => {
    let failures = 2;
    vi.mocked(supabaseFetch).mockImplementation(async () => {
      if (failures-- > 0) throw new Error('Supabase request failed: 503 upstream unavailable');
      return 77 as never;
    });
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    expect(getLiveRoomWriterEpochStatus().state).toBe('pending');
    await vi.advanceTimersByTimeAsync(0);
    expect(rpcCalls()).toHaveLength(1);
    expect(getLiveRoomWriterEpochStatus().state).toBe('pending'); // waiting to retry: not yet an identity
    await vi.advanceTimersByTimeAsync(WRITER_EPOCH_BOOT_BACKOFF_MS[0]!);
    expect(rpcCalls()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(WRITER_EPOCH_BOOT_BACKOFF_MS[1]!);
    await settleLiveRoomWriterEpoch();
    expect(rpcCalls()).toHaveLength(3);
    expect(getLiveRoomWriterEpoch()).toBe(77);
    expect(getLiveRoomWriterEpochStatus()).toMatchObject({ state: 'allocated', epoch: 77, attempts: 3 });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(rpcCalls()).toHaveLength(3); // fixed for the lifetime: never asked again
  });

  it('gives up after the bounded attempts: legacy epoch 0, reported as failed, and never retried afterwards', async () => {
    vi.mocked(supabaseFetch).mockRejectedValue(new Error('Supabase request timed out'));
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await vi.advanceTimersByTimeAsync(TOTAL_BACKOFF_MS);
    await settleLiveRoomWriterEpoch();
    expect(rpcCalls()).toHaveLength(WRITER_EPOCH_BOOT_BACKOFF_MS.length + 1);
    expect(getLiveRoomWriterEpoch()).toBe(0);
    expect(getLiveRoomWriterEpochStatus()).toMatchObject({ state: 'failed', epoch: 0 });
    expect(getLiveRoomWriterEpochStatus().lastError).toMatch(/timed out/);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(rpcCalls()).toHaveLength(WRITER_EPOCH_BOOT_BACKOFF_MS.length + 1);
  });

  it('a database without the fence migration (function missing) is legacy by design: one attempt, no retry, not a failure', async () => {
    vi.mocked(supabaseFetch).mockRejectedValue(new Error('Supabase request failed: 404 {"code":"PGRST202","message":"Could not find the function public.next_room_writer_epoch"}'));
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await settleLiveRoomWriterEpoch();
    expect(rpcCalls()).toHaveLength(1);
    expect(getLiveRoomWriterEpoch()).toBe(0);
    expect(getLiveRoomWriterEpochStatus().state).toBe('legacy_fence_absent');
  });

  it('a reply that is not a positive number is final: no retry (asking again will not change it)', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue(undefined as never);
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await settleLiveRoomWriterEpoch();
    expect(rpcCalls()).toHaveLength(1);
    expect(getLiveRoomWriterEpochStatus().state).toBe('failed');
  });

  it('a non-transient error (configuration, a 4xx) is final: no retry, so tests and tools with no database do not wait', async () => {
    vi.mocked(supabaseFetch).mockRejectedValue(new Error('SUPABASE_URL is required.'));
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await settleLiveRoomWriterEpoch();
    expect(rpcCalls()).toHaveLength(1);
    expect(getLiveRoomWriterEpochStatus()).toMatchObject({ state: 'failed', epoch: 0 });
  });
});
