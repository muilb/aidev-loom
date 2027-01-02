// T-16-83: main hỏi hệ điều hành một lần rồi gửi cho giao diện qua tham số của trang; preload đọc lại.
import { describe, expect, it } from 'vitest';
import { systemName } from '../src/main/system.ts';
import { systemArg, systemFromArgs } from '../src/shared/ipc.ts';

describe('T-16-83 — hệ điều hành gửi cho giao diện', () => {
  it('T-16-83: Linux là linux; Windows và hệ khác dùng câu gốc', () => {
    expect(['linux', 'win32', 'darwin'].map((p) => systemName(p as NodeJS.Platform))).toEqual(['linux', 'windows', 'windows']);
  });

  it('T-16-83: preload đọc đúng giá trị main gắn; thiếu hoặc lạ thì là windows', () => {
    for (const s of ['linux', 'windows'] as const) expect(systemFromArgs(['electron', systemArg(s), '--x'])).toBe(s);
    for (const argv of [[], ['--aidev-system=bsd']]) expect(systemFromArgs(argv)).toBe('windows');
  });
});
