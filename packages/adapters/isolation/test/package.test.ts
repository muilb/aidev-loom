import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from '../src/index.ts';

describe('@aidev/adapter-isolation', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/adapter-isolation');
  });
});
