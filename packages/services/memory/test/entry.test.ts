// Parse + validate một mục memory (T-15-03; F15 R15, R18, R20).
import { MEMORY_ENTRY_LIMITS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { bodyLinks, FRONTMATTER_LIMITS, parseEntry } from '../src/entry.ts';

const SPEC = `---
id: auth-token-refresh
title: Refresh token phải đi qua TokenService
summary: Không gọi /oauth/refresh trực tiếp; TokenService xử lý khoá và retry
type: pitfall            # convention | decision | pitfall | howto | domain | moc
paths: [src/auth/**, src/api/client.ts]
tags: [auth, oauth]
related: [auth-moc, api-error-format]
status: active           # active | deprecated | superseded
supersedes: []
sources:                 # bắt buộc, trừ type: moc
  - { session: "aidev/mui/41-sua-loi-refresh", pr: 812, sha: 3f2a1c9 }
created: 2026-12-09
updated: 2026-12-09
---
Gọi thẳng endpoint gây race khi 2 tab cùng refresh (PR #812). Xem [[auth-moc]] và [[session-store|kho session]].
`;
const FILE = '.aidev/memory/auth/auth-token-refresh.md';

/** Mục tối thiểu `x-y`, thêm / thay dòng frontmatter. */
const md = (o: { drop?: string[]; add?: string[]; body?: string } = {}) => {
  const base = ['id: x-y', 'title: Tên', 'summary: Tóm tắt', 'type: pitfall', 'sources: [{ pr: 1 }]'];
  return ['---', ...base.filter((l) => !(o.drop ?? []).some((d) => l.startsWith(`${d}:`))), ...(o.add ?? []), '---', o.body ?? 'thân'].join('\n');
};
const at = (text: string, path = '.aidev/memory/x-y.md') => parseEntry(path, text);
const issues = (text: string, path?: string) => {
  const r = at(text, path);
  return 'issues' in r ? r.issues.map((i) => [i.field, i.message]) : 'hợp lệ';
};
const entry = (text: string, path?: string) => {
  const r = at(text, path);
  if ('issues' in r) throw new Error(JSON.stringify(r.issues));
  return r.entry;
};

describe('service-memory — đọc một mục (T-15-03, F15 R15)', () => {
  it('mẫu của spec §4.3 đọc đủ trường; `related` và [[id]] thành links; CRLF và BOM không đổi kết quả', () => {
    const e = entry(SPEC, FILE);
    expect(e).toMatchObject({
      path: FILE,
      frontmatter: {
        id: 'auth-token-refresh', type: 'pitfall', status: 'active', paths: ['src/auth/**', 'src/api/client.ts'], tags: ['auth', 'oauth'],
        sources: [{ session: 'aidev/mui/41-sua-loi-refresh', pr: 812, sha: '3f2a1c9' }], created: '2026-12-09',
      },
      links: ['auth-moc', 'api-error-format', 'session-store'],
    });
    expect(e.body).toMatch(/^Gọi thẳng .*kho session\]\]\.$/);
    expect(entry(`\ufeff${SPEC.replaceAll('\n', '\r\n')}`, FILE)).toEqual(e);
  });

  it('chữ giữ đúng như viết: sha toàn số hay dạng 12e4567, title là số / ngày không bị đổi kiểu', () => {
    const f = entry(md({ drop: ['sources', 'title'], add: ['title: 2024', 'sources: [{ sha: 1234567 }, { sha: 12e4567, pr: 7 }]'] })).frontmatter;
    expect([f.title, f.sources]).toEqual(['2024', [{ sha: '1234567' }, { sha: '12e4567', pr: 7 }]]);
  });

  it('AC-15-04: `summary` hai dòng, thiếu `sources` với pitfall → lỗi đúng trường; moc không cần sources', () => {
    expect(issues(md({ drop: ['summary'], add: ['summary: "một\\nhai"'] }))).toEqual([['summary', 'Phải nằm trên một dòng']]);
    expect(issues(md({ drop: ['summary'], add: ['summary: |', '  một', '  hai'] }))).toEqual([['summary', 'Phải nằm trên một dòng']]);
    expect(issues(md({ drop: ['sources'] }))).toEqual([['sources', 'Bắt buộc có ít nhất một nguồn (trừ type: moc)']]);
    expect(issues(md({ drop: ['sources'], add: ['sources: [{}]'] }))).toEqual([['sources.0', 'Cần ít nhất một trong session, pr, sha, doc, wiki']]);
    expect(entry(md({ drop: ['sources', 'type'], add: ['type: moc'] })).frontmatter.type).toBe('moc');
  });

  it('F15 R15: vượt giới hạn, thiếu trường, trường lạ, type lạ, id khác tên file → lỗi, không trích nội dung', () => {
    const bad = md({ drop: ['title', 'type'], add: [`title: ${'t'.repeat(81)}`, 'type: bi-mat', 'bi-mat: 1', `tags: [${'a,'.repeat(11)}]`] });
    expect(issues(bad)).toEqual([
      ['title', 'Vượt giới hạn 80'], ['type', 'Chỉ nhận: convention, decision, pitfall, howto, domain, moc'],
      ['tags', 'Vượt giới hạn 10'], [null, 'Có 1 trường lạ'],
    ]);
    expect(issues(md({ drop: ['title'] }))).toEqual([['title', 'Thiếu hoặc sai kiểu (cần string)']]);
    expect(issues(md({ drop: ['title'], add: ['title: ""'] }))).toEqual([['title', 'Không được để trống']]);
    expect(issues(md({ add: ['related: [Bi_Mat]'] }))).toEqual([['related.0', 'Sai định dạng']]);
    expect(issues(md(), '.aidev/memory/khac.md')).toEqual([['id', 'Phải trùng tên file']]);
    expect(issues(md({ add: [`related: [${'A,'.repeat(20)}]`] }))).toHaveLength(10);
  });

  it('F15 R15: thân ≤ 2 KB (moc ≤ 8 KB) tính theo byte UTF-8', () => {
    const { bodyBytes, mocBodyBytes } = MEMORY_ENTRY_LIMITS;
    const moc = { drop: ['type'], add: ['type: moc'] };
    expect(issues(md({ body: 'x'.repeat(bodyBytes) }))).toBe('hợp lệ');
    expect(issues(md({ body: 'é'.repeat(bodyBytes / 2 + 1) }))).toEqual([['body', 'Thân vượt 2 KB']]);
    expect(issues(md({ ...moc, body: 'x'.repeat(mocBodyBytes) }))).toBe('hợp lệ');
    expect(issues(md({ ...moc, body: 'x'.repeat(mocBodyBytes + 1) }))).toEqual([['body', 'Thân vượt 8 KB']]);
  });

  it('thiếu hoặc hỏng frontmatter → lỗi có số dòng của file, không trích nội dung', () => {
    const none = [[null, 'Thiếu frontmatter (khối YAML giữa hai dòng ---)']];
    for (const t of ['', '# chỉ có thân', '---\nid: x-y\n', '\n---\nid: x-y\n---\n', '---\n---\n']) expect(issues(t)).toEqual(none);
    expect(issues('---\nid: x-y\ntitle: [bi-mat\n---\n')).toEqual([[null, expect.stringMatching(/^Frontmatter YAML không đọc được \(dòng [34]\)$/)]]);
    expect(issues(md({ add: ['title: bi-mat'] }))).toEqual([[null, 'Frontmatter YAML không đọc được (dòng 7)']]);
    expect(issues('---\n- a\n---\n')).toEqual([[null, 'Thiếu hoặc sai kiểu (cần object)']]);
  });

  it('YAML gây hại: alias, khoá __proto__, lồng sâu, quá nhiều khoá → lỗi nhanh, không đổi prototype', () => {
    expect(issues(md({ drop: ['title'], add: ['title: &a Tên', 'tags: [*a]'] }))).toEqual([[null, 'Frontmatter không được dùng alias YAML (*tên)']]);
    expect(issues(md({ add: ['__proto__: { status: deprecated, hong: 1 }'] }))).toEqual([[null, 'Có 1 trường lạ']]);
    expect(({} as { hong?: unknown }).hong).toBeUndefined();
    expect(issues(md({ drop: ['title'], add: ['title: !!binary aGk='] }))).toEqual([['title', 'Thiếu hoặc sai kiểu (cần string)']]);
    const deep = [[null, 'Frontmatter lồng quá sâu hoặc quá nhiều phần tử']];
    const nest = (n: number) => `tags: ${'['.repeat(n)}${']'.repeat(n)}`;
    expect(issues(md({ add: [nest(FRONTMATTER_LIMITS.depth)] }))).toEqual(deep);
    expect(issues(md({ add: [nest(3)] }))).toEqual([['tags.0', 'Thiếu hoặc sai kiểu (cần string)']]);
    const t0 = performance.now();
    for (const y of ['- '.repeat(16_000), '? '.repeat(16_000), '['.repeat(32_000), Array.from({ length: 6000 }, (_, i) => `${i.toString(36)}:`).join('\n')]) {
      expect(issues(`---\n${y}\n---\n`)).toEqual(deep);
    }
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('mục lớn nhất mà schema nhận (20 paths, 50 nguồn đủ trường) vẫn trong trần từ tố', () => {
    const src = '  - session: s\n    pr: 1\n    sha: aaaaaaa\n    doc: d\n    wiki: w\n'.repeat(50);
    const list = (k: string, n: number) => `${k}:\n${Array.from({ length: n }, (_, i) => `  - ${k}-${i}\n`).join('')}`;
    expect(issues(md({ drop: ['sources'], add: [`sources:\n${src}${list('paths', 20)}${list('tags', 10)}${list('related', 20)}${list('supersedes', 20)}`] }))).toBe('hợp lệ');
  });

  it('đường dẫn lạ (ký tự điều khiển, đảo chiều, `\\`, byte không phải UTF-8, `..`, không phải .md, quá dài) → lỗi, thông báo đã làm sạch', () => {
    const paths = ['a\nb/x-y.md', '\u202eb/x-y.md', 'a\\x-y.md', '\ufffd/x-y.md', '../x-y.md', './x-y.md', 'x-y.txt', '.md', `${'d/'.repeat(250)}x-y.md`];
    for (const p of paths) {
      const r = at(md(), `.aidev/memory/${p}`);
      expect('issues' in r && r.issues[0]?.message).toBe('Đường dẫn không dùng được cho mục memory');
      expect('issues' in r && r.issues[0]?.file).toMatch(/^[^\p{Cc}\p{Cf}]{1,500}$/u);
    }
    expect(issues(md(), '.aidev/memory')).toHaveLength(1);
    expect(entry(md(), '.aidev/memory/xác thực/サブ/x-y.md').path).toBe('.aidev/memory/xác thực/サブ/x-y.md');
  });

  it('F15 R20: links không trùng, không gồm chính nó; bỏ [[…]] trong code; nhận bí danh trong bảng, mục con, ![[nhúng]]', () => {
    expect(entry(md({ add: ['related: [b-b, x-y, a-a]'], body: '[[a-a]] [[x-y]] [[c-c#mục|tên]] [[c-c]]' })).links).toEqual(['b-b', 'a-a', 'c-c']);
    expect(bodyLinks('| [[a-a\\|A]] | ![[b-b]] |\n[[c c]] [[ d-d ]] [[]] [[#mục]] [[x\ny]] [[[e-e]]')).toEqual(['a-a', 'b-b', 'c c', 'd-d', 'e-e']);
    expect(bodyLinks('`[[a-a]]` ``[[b-b]] ` [[b-b]]`` `` ` [[g-g]]\n```sh\nif [[ -f x ]]; then\n```\n[[c-c]]\n  ~~~\n[[d-d]]\n  ~~~\n[[e-e]]\n```\n[[f-f]]')).toEqual(['g-g', 'c-c', 'e-e']);
    const t0 = performance.now();
    for (const b of ['['.repeat(100_000), '[[a'.repeat(40_000), '`'.repeat(100_001), '```\n'.repeat(20_001)]) bodyLinks(b);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
