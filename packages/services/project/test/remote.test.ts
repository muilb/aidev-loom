// INV-12: địa chỉ remote được lưu và hiện chỉ còn máy và đường dẫn.
import { originMatches, webUrlOf } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { redactOrigin, redactRemote } from '../src/remote.ts';

it.each<[string, string, string]>([
  ['tên và mật khẩu', 'https://an:pw@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['chỉ có token', 'https://t0k@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu có @', 'https://an:p@ss@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu có /', 'https://an:p/ss@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu bắt đầu bằng số, có /', 'https://an:12/ss@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu có cả @ và /', 'https://an:p@s/s@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['token có /', 'https://t0/k@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu có ?', 'https://an:p?ss@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu có #', 'https://an:p#ss@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['mật khẩu bằng số, có ?chữ=', 'https://an:12?a=b@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['token có ?chữ=', 'https://t0k?a=b@example.com/a/b.git', 'https://example.com/a/b.git'],
  ['token sau ?', 'https://example.com/a/b.git?private_token=t0k', 'https://example.com/a/b.git'],
  ['tham số có @', 'https://example.com/a/b?user=an@example.org&token=t0k', 'https://example.com/a/b'],
  ['sau #', 'https://example.com/a/b#t0k', 'https://example.com/a/b'],
  ['có đủ, cổng, viết hoa', 'HTTPS://an:p@ss@Example.com:8443/a/b.git?x=t0k', 'HTTPS://Example.com:8443/a/b.git'],
  ['máy là IPv6', 'http://an:pw@[::1]:3000/a/b', 'http://[::1]:3000/a/b'],
  ['ssh', 'ssh://an:p/ss@git.local:22/a/b.git', 'ssh://git.local:22/a/b.git'],
  ['ssh dạng máy:đường dẫn', 'an@git.local:a/b.git', 'git@git.local:a/b.git'],
  ['ssh dạng máy:đường dẫn, có mật khẩu', 'an:p@s/s\\w@git.local:a/b.git?t=t0k', 'git@git.local:a/b.git'],
  ['ssh dạng máy:đường dẫn, máy là IPv6', 'an:pw@[::1]:a/b.git', 'git@[::1]:a/b.git'],
  ['git qua chương trình phụ', 'codecommit::ap-northeast-1://ho-so@kho', 'codecommit::ap-northeast-1://kho'],
  ['file có tên người dùng', 'file://an:pw@may/kho', 'file://may/kho'],
])('bỏ đăng nhập: %s', (_n, url, want) => {
  expect(redactRemote(url)).toBe(want);
  expect(redactRemote(want)).toBe(want);
});

it.each([
  'https://example.com/a/b.git', 'https://example.com:8443/a/b/', 'https://example.com/scm/~an@example.org/b.git', 'git@example.com:a/b.git', 'example.com:a/b.git',
  'C:\\Users\\an@cty\\kho', 'C:/Users/an@cty/kho', '\\\\may\\an@cty\\kho', '/home/an@cty:1/kho', '../an@cty:1/kho', 'file:///D:/an@cty/kho', 'kho', '',
])('không có đăng nhập thì giữ nguyên: %s', (url) => {
  expect(redactRemote(url)).toBe(url);
});

it('không có remote → null, có remote → không bao giờ thành null hay trống', () => {
  expect(redactRemote(null)).toBeNull();
  for (const odd of ['https://', 'https://@', 'https://an:pw@', 'https://?t0k', '@:', 'an@:x']) {
    const out = redactRemote(odd);
    expect(out, odd).toBeTruthy();
    expect(out, odd).not.toMatch(/pw|t0k/);
  }
});

it('sau khi bỏ đăng nhập vẫn suy ra được trang web của repo để mở PR', () => {
  for (const url of ['https://an:p@ss@example.com/a/b.git', 'ssh://an@example.com:22/a/b.git', 'an@example.com:a/b.git']) expect(webUrlOf(redactRemote(url) ?? ''), url).toBe('https://example.com/a/b');
});

it('địa chỉ dài cố ý làm chậm vẫn xong nhanh', () => {
  const t0 = Date.now();
  for (const s of ['a@', ':', '/~', '?a=', '[', 'a@b:']) for (const head of ['https://', '']) redactRemote(`${head}${s.repeat(50_000)}`);
  expect(Date.now() - t0).toBeLessThan(2_000);
});

it.each([
  'codecommit://dev-profile@app',
  'codecommit::ap-northeast-1://dev-profile@app',
  'https://an:pw@example.com/a/b.git',
  'git@example.com:a/b.git',
])('F10 R5: địa chỉ đã ghi nhận (bỏ thông tin đăng nhập) khớp với chính địa chỉ lúc đẩy: %s', (raw) => {
  const kept = redactOrigin({ fetch: [raw], push: [raw] });
  expect(kept).not.toBeNull();
  expect(originMatches({ fetch: [raw], push: [raw] }, kept ?? { fetch: [], push: [] })).toBe(true);
  expect(originMatches({ fetch: [raw], push: ['codecommit::ap-northeast-1://dev-profile@khac'] }, kept ?? { fetch: [], push: [] })).toBe(false);
});

it('F10 R5: CodeCommit giữ tên profile khi ghi; profile khác (có thể là tài khoản AWS khác) là địa chỉ khác', () => {
  const raw = 'codecommit::ap-northeast-1://dev-profile@app';
  const kept = redactOrigin({ fetch: [raw], push: [raw] }) ?? { fetch: [], push: [] };
  expect(kept).toEqual({ fetch: [raw], push: [raw] });
  expect(originMatches({ fetch: [raw], push: ['codecommit::ap-northeast-1://prod-profile@app'] }, kept)).toBe(false);
  expect(originMatches({ fetch: [raw], push: ['codecommit::ap-northeast-1://app'] }, kept)).toBe(false);
  // Dạng có `:` trước `@` không phải profile: vẫn bỏ như thông tin đăng nhập.
  expect(redactOrigin({ fetch: ['codecommit://an:pw@app'], push: ['codecommit://an:pw@app'] })).toEqual({ fetch: ['codecommit://app'], push: ['codecommit://app'] });
});
