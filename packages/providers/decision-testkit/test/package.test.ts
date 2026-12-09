import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from '../src/index.ts';

describe('@aidev/decision-testkit', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/decision-testkit');
  });
});
