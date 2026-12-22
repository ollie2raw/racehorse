import express from 'express';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { applyAppHardening } from './applyAppHardening';

async function headersOf(harden: boolean): Promise<Headers> {
  const app = express();
  if (harden) applyAppHardening(app);
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    return (await fetch(`http://127.0.0.1:${port}/ping`)).headers;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('applyAppHardening', () => {
  it('removes the x-powered-by header from real responses', async () => {
    expect((await headersOf(false)).get('x-powered-by')).toBe('Express');
    expect((await headersOf(true)).get('x-powered-by')).toBeNull();
  });
});
