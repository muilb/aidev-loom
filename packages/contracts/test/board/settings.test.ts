import { expect, it } from 'vitest';
import { groupFingerprint } from '../../src/index.ts';

it('dấu nhận dạng chia nhóm bốn ký tự, không dư khoảng trắng ở cuối, bỏ khoảng trắng thì còn nguyên', () => {
  const fingerprint = '0123456789abcdef'.repeat(4);
  expect(groupFingerprint(fingerprint)).toBe(Array.from({ length: 4 }, () => '0123 4567 89ab cdef').join(' '));
  expect(groupFingerprint(fingerprint).replaceAll(' ', '')).toBe(fingerprint);
});
