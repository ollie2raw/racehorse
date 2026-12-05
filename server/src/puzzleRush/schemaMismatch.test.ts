import { describe, expect, it } from 'vitest';
import { isRushSchemaMismatch, rushSchemaMismatchCode } from './schemaMismatch';

const postgrest = (code: string, status = 400) =>
  new Error(`Supabase request failed: ${status} {"code":"${code}","details":null,"hint":null,"message":"x"}`);

describe('isRushSchemaMismatch', () => {
  it.each(['PGRST204', 'PGRST205', 'PGRST202', '42703', '42883', '42P01'])('recognises %s from the database', (code) => {
    expect(isRushSchemaMismatch(postgrest(code))).toBe(true);
    expect(rushSchemaMismatchCode(postgrest(code))).toBe(code);
  });

  it('recognises a missing column named in the message', () => {
    const error = new Error(
      `Supabase request failed: 400 {"code":"PGRST204","message":"Could not find the 'assigned_puzzle_ids' column of 'rush_runs' in the schema cache"}`,
    );
    expect(isRushSchemaMismatch(error)).toBe(true);
  });

  it('does not treat ordinary failures as a schema mismatch', () => {
    expect(isRushSchemaMismatch(postgrest('23505', 409))).toBe(false);
    expect(isRushSchemaMismatch(new Error('Supabase request failed: 500 internal error'))).toBe(false);
    expect(isRushSchemaMismatch(new Error('Supabase circuit breaker is open — skipping read: /rest/v1/x'))).toBe(false);
    expect(isRushSchemaMismatch(new Error('Failed to create or recover puzzle rush run.'))).toBe(false);
    expect(isRushSchemaMismatch(new Error('rush_legacy_writer_fenced'))).toBe(false);
  });

  it('does not match a schema code that did not come from a database response', () => {
    expect(isRushSchemaMismatch(new Error('user typed PGRST204'))).toBe(false);
    expect(isRushSchemaMismatch(null)).toBe(false);
    expect(isRushSchemaMismatch(undefined)).toBe(false);
    expect(rushSchemaMismatchCode(new Error('nothing here'))).toBeNull();
  });
});
