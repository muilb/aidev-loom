// Luật so địa chỉ repo dùng chung cho engine và giao diện (F17 R3, R30; AC-17-24).
import { expect, it } from 'vitest';
import { RepoUrlSchema, repoKey, stationRepoUrl } from '../../src/index.ts';

it('cùng repo viết khác cách → cùng khoá; khác repo hoặc khác máy → khác khoá', () => {
  const same = [
    'https://github.com/A/web.git', 'https://github.com/a/web/', 'http://github.com/a/web', 'git@github.com:a/web.git', 'ssh://git@github.com:22/a/web',
    'https://an:pw@github.com/a/web', 'https://github.com/a/web?x=1',
  ];
  expect(new Set(same.map(repoKey))).toEqual(new Set(['github.com/a/web']));
  expect(['https://github.com/a/web2', 'https://git.local/a/web', 'https://github.com/b/web'].map(repoKey)).toEqual(['github.com/a/web2', 'git.local/a/web', 'github.com/b/web']);
});

it('đường dẫn trên máy và địa chỉ trống → không so, không gửi', () => {
  for (const local of [null, '', 'C:\\Users\\an\\web', 'C:/Users/an/web', '/home/an/web', 'file:///home/an/web', '\\\\may\\web', '../web']) {
    expect([repoKey(local), stationRepoUrl(local)], String(local)).toEqual([null, null]);
  }
});

it('địa chỉ gửi lên trạm không kèm đăng nhập hay phần sau `?`, và trạm nhận được', () => {
  const sent = ['an@host:a/b', 'https://token@github.com/a/b?x=y', 'ssh://an:pw@git.local:22/a/b.git'].map(stationRepoUrl);
  expect(sent).toEqual(['git@host:a/b', 'https://github.com/a/b', 'ssh://git@git.local:22/a/b.git']);
  expect(sent.every((u) => RepoUrlSchema.safeParse(u).success)).toBe(true);
});
