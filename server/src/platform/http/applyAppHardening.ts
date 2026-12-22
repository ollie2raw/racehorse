import type { Express } from 'express';

/** Settings every response should carry; kept out of index.ts so a test can exercise it on a real app. */
export function applyAppHardening(app: Express): void {
  // Do not announce the framework in every response.
  app.disable('x-powered-by');
}
