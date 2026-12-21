import { expect, it } from 'vitest';
// THROWAWAY (PR to be closed, never merged): proves that one failing server shard turns CI Gate red.
it('deliberately fails', () => { expect(1).toBe(2); });
