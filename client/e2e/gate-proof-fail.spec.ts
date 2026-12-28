import { test, expect } from '@playwright/test';
test('gate proof: deliberately failing changed spec', () => {
  expect(1).toBe(2);
});
