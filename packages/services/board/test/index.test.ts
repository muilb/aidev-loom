import { expect, it } from 'vitest';
import { PACKAGE_NAME } from '../src/index.ts';

it('T-17-05: package nạp được', () => {
  expect(PACKAGE_NAME).toBe('@aidev/service-board');
});
