// T-16-83: main hỏi hệ điều hành một lần rồi ghi vào địa chỉ trang cho giao diện.
import { describe, expect, it } from 'vitest';
import { withSystem } from '../src/main/system.ts';

describe('T-16-83 — hệ điều hành gửi cho giao diện', () => {
  const urls = ['aidev://app/index.html', 'aidev://app/index.html?window=session&sessionId=s1'];

  it('T-16-83: Linux thêm system=linux, giữ các tham số đang có', () => {
    expect(urls.map((u) => withSystem(u, 'linux'))).toEqual(['aidev://app/index.html?system=linux', 'aidev://app/index.html?window=session&sessionId=s1&system=linux']);
  });

  it('T-16-83: Windows giữ nguyên địa chỉ', () => {
    for (const u of urls) expect(withSystem(u, 'win32')).toBe(u);
  });
});
