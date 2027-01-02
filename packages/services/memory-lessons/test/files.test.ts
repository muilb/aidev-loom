// T-15-35: từ ghi nhớ thành file của kho (F15 R39, AC-15-41). Kho thử là chữ thật, đọc lại bằng bộ đọc và lint của app.
import { redactSecrets } from '@aidev/contracts';
import { lintMemory, parseEntry, type TeamEntry } from '@aidev/service-memory';
import { describe, expect, it } from 'vitest';
import { buildLessonFiles, fromEdit, type LessonChoice, type LessonNote, type LessonPlan, type LessonStamp, type LessonStore, suggestId, usableNotePaths } from '../src/index.ts';

const STAMP: LessonStamp = { decidedBy: 'Người chốt', date: '2027-01-02', sprint: 'Sprint 3', lang: 'vi' };
const NOTE: LessonNote = {
  outcome: 'failure', title: 'Refresh token phải đi qua TokenService', what: 'Hai tab cùng refresh thì một tab bị đăng xuất.', why: 'Mỗi tab gọi thẳng endpoint.',
  next: 'Luôn gọi qua TokenService.', paths: ['src/auth/token.ts'], tags: ['auth'], sources: [{ session: 'aidev/ai-do/41-x', pr: 812, sha: '3f2a1c9' }], cards: ['WS-12'],
};
const choice = (over: Partial<LessonNote> = {}, rest: Partial<LessonChoice> = {}): LessonChoice => ({ key: 'n1', note: { ...NOTE, ...over }, ...rest });
const file = (id: string, lines: string[], body: string, dir = '') => ({ path: `.aidev/memory/${dir}${id}.md`, text: `---\nid: ${id}\n${lines.join('\n')}\n---\n${body}\n` });
const OLD = file('luat-cu', ['title: Luật cũ', 'summary: Gọi thẳng endpoint   # ghi chú', 'type: howto', 'status: active   # còn dùng', 'sources:', '  - { pr: 7 }', 'created: 2026-01-01'], 'Xem [[auth-moc]].');
const AUTH = file('auth-moc', ['title: Xác thực', 'summary: Mục lục', 'type: moc', 'paths: [src/auth/**]'], '- [[luat-cu]] — Gọi thẳng endpoint');
const STORE: LessonStore = [AUTH, OLD];

/** Kho sau khi ghi, và mọi lỗi R21 của nó. */
async function applied(store: LessonStore, plan: LessonPlan) {
  const texts = new Map([...store.map((f) => [f.path, f.text] as const), ...plan.files.map((f) => [f.path, f.content] as const)]);
  const entries = [...texts].map(([p, text]) => parseEntry(p, text)).map((r) => ('entry' in r ? r.entry : expect.fail(JSON.stringify(r.issues)))) as TeamEntry[];
  return { entries, lint: await lintMemory({ entries, issues: [] }, [...texts.keys(), 'src/auth/token.ts', 'src/a.ts']) };
}
const text = (p: LessonPlan, id: string) => p.files.find((f) => f.path.endsWith(`/${id}.md`))?.content ?? '';

describe('AC-15-41: bài học thành file của kho', () => {
  it('mục mới đủ phần, và chỉ thêm đúng một dòng vào trang mục lục khớp', async () => {
    const plan = buildLessonFiles([choice()], STORE, STAMP);
    expect(plan.issues).toEqual([]);
    expect(plan.files.map((f) => [f.path, f.before === null, f.keys, f.hidden])).toEqual([
      ['.aidev/memory/auth-moc.md', false, ['n1'], false], ['.aidev/memory/refresh-token-phai-di-qua-tokenservice.md', true, ['n1'], false],
    ]);
    expect(text(plan, 'auth-moc')).toBe(`${AUTH.text}- [[refresh-token-phai-di-qua-tokenservice]] — Luôn gọi qua TokenService.\n`);
    expect(text(plan, 'refresh-token-phai-di-qua-tokenservice')).toBe(`---
id: refresh-token-phai-di-qua-tokenservice
title: Refresh token phải đi qua TokenService
summary: Luôn gọi qua TokenService.
type: pitfall
paths:
  - src/auth/token.ts
tags:
  - auth
  - outcome/failure
status: active
sources:
  - session: aidev/ai-do/41-x
    pr: 812
    sha: 3f2a1c9
created: 2027-01-02
updated: 2027-01-02
---
**Chuyện gì:** Hai tab cùng refresh thì một tab bị đăng xuất.

**Vì sao:** Mỗi tab gọi thẳng endpoint.

**Lần sau làm gì:** Luôn gọi qua TokenService.

Chốt: Người chốt, 2027-01-02. Lấy từ: WS-12, Sprint 3
`);
    expect((await applied(STORE, plan)).lint).toEqual([]);
    expect(buildLessonFiles([choice()], STORE, STAMP)).toEqual(plan);
  });

  it('tiếng Nhật, kho trống → `lesson-<ngày>-<số>` và `lesson-moc`; lint không lỗi, không cảnh báo mồ côi', async () => {
    const ja = { title: '認証は共通処理を通す', what: '二つのタブで失敗した。', why: '直接呼んでいた。', next: '共通処理を使う。', outcome: 'success' as const, paths: [] };
    const plan = buildLessonFiles([choice(ja), choice({ ...ja, title: '別の教訓' }, { key: 'n2' })], [], { ...STAMP, lang: 'ja' });
    expect(plan.files.map((f) => f.path.slice(14))).toEqual(['lesson-2027-01-02-1.md', 'lesson-2027-01-02-2.md', 'lesson-moc.md']);
    expect(text(plan, 'lesson-moc')).toContain('- [[lesson-2027-01-02-1]] — 共通処理を使う。\n- [[lesson-2027-01-02-2]]');
    expect(text(plan, 'lesson-2027-01-02-1')).toMatch(/type: howto[\s\S]*outcome\/success[\s\S]*確定: Người chốt、2027-01-02。/);
    expect((await applied([], plan)).lint).toEqual([]);
  });

  it('thân quá 2 KB → báo số byte, không cắt, không có file nào; bài học khác vẫn dựng', () => {
    const long = '長'.repeat(500);
    const plan = buildLessonFiles([choice({ what: long, why: long, next: long }), choice({ title: 'Mục khác' }, { key: 'n2' })], STORE, STAMP);
    expect(plan.issues).toEqual([{ key: 'n1', code: 'body_too_large', bytes: plan.bodyBytes.n1 }]);
    expect(plan.bodyBytes.n1).toBeGreaterThan(4500);
    expect(plan.files.flatMap((f) => f.keys)).toEqual(['n2', 'n2']);
  });

  it('đường dẫn AI ghi: `..`, tuyệt đối, `.aidev/`, file không có → bỏ', async () => {
    const files = ['src/a.ts', 'src/auth/token.ts', '.aidev/memory/x.md', 'app/[id]/page.tsx'];
    expect(await usableNotePaths(['../x', 'src/../src/a.ts', '/src/a.ts', 'C:\\src\\a.ts', '~/a', '.aidev/memory/x.md', '.AIDEV/memory/x.md', 'src/b.ts', 'src\u200b/a.ts'], files)).toEqual([]);
    expect(await usableNotePaths(['./src/a.ts', 'src\\a.ts', 'src/auth/**', 'app/[id]/page.tsx'], files)).toEqual(['src/a.ts', 'src/auth/**', 'app/[id]/page.tsx']);
    expect(text(buildLessonFiles([choice({ paths: ['../x', '/etc/x'] })], [], STAMP), 'refresh-token-phai-di-qua-tokenservice')).not.toContain('paths');
  });
});

describe('id, tag, chữ', () => {
  it('trùng thì thêm số, kể cả trùng file sai định dạng và khác hoa thường; tên thiết bị Windows không dùng', () => {
    const broken = { path: '.aidev/memory/sub/Chay-Test.md', text: 'hỏng' };
    const plan = buildLessonFiles([choice({ title: 'Chạy test' }), choice({ title: 'Chạy test' }, { key: 'n2' })], [broken], STAMP);
    expect(plan.files.map((f) => f.path.slice(14))).toEqual(['chay-test-2.md', 'chay-test-3.md', 'lesson-moc.md']);
    expect(suggestId('CON', '2027-01-02', new Set())).toBe('lesson-2027-01-02-1');
    expect(suggestId('x'.repeat(90), '2027-01-02', new Set(['x'.repeat(55)]))).toBe(`${'x'.repeat(55)}-2`);
  });

  it('id người dùng đặt: sai dạng, đã có, hai bài học đặt giống nhau → báo; id gợi ý nhường id đã đặt', () => {
    const codes = (...c: LessonChoice[]) => buildLessonFiles(c, STORE, STAMP).issues.map((i) => [i.key, i.code]);
    expect(codes(choice({}, { id: 'Có Dấu' }))).toEqual([['n1', 'bad_id']]);
    expect(codes(choice({}, { id: 'aux' }))).toEqual([['n1', 'bad_id']]);
    expect(codes(choice({}, { id: 'luat-cu' }))).toEqual([['n1', 'id_taken']]);
    expect(codes(choice({}, { id: 'moi' }), choice({}, { key: 'n2', id: 'moi' }))).toEqual([['n2', 'id_taken']]);
    const plan = buildLessonFiles([choice({ title: 'Chạy test' }), choice({}, { key: 'n2', id: 'chay-test' })], [], STAMP);
    expect(plan.files.map((f) => [f.path.slice(14), f.keys])).toEqual([['chay-test-2.md', ['n1']], ['chay-test.md', ['n2']], ['lesson-moc.md', ['n1', 'n2']]]);
  });

  it('tag `outcome…` do AI hay người gõ thì bỏ; không quá 10 tag', () => {
    const plan = buildLessonFiles([choice({ tags: ['outcome/success', 'Outcome', 'ｏutcome/x', ...Array.from({ length: 12 }, (_, i) => `t${i}`)] })], [], STAMP);
    const tags = /tags:\n((?: {2}- .*\n)+)/.exec(text(plan, 'refresh-token-phai-di-qua-tokenservice'))?.[1]?.trim().split('\n') ?? [];
    expect([tags.length, tags.filter((t) => /utcome/i.test(t))]).toEqual([10, ['  - outcome/failure']]);
  });

  it('chữ giống YAML hay có xuống dòng không đổi được khuôn của file', async () => {
    const plan = buildLessonFiles([choice({ title: 'a: b\n---\nstatus: deprecated', next: '# 2024 [[khong-co|tên]] "x"' }, { id: 'tho' })], [], STAMP);
    const e = (await applied([], plan)).entries.find((x) => x.frontmatter.id === 'tho');
    expect([e?.frontmatter.title, e?.frontmatter.status, e?.frontmatter.summary]).toEqual(['a: b --- status: deprecated', 'active', '# 2024 [[khong-co|tên]] "x"']);
    expect(e?.body).toContain('**Lần sau làm gì:** # 2024 tên "x"');
    expect((await applied([], plan)).lint).toEqual([]);
  });

  it('ký tự ẩn: giữ nguyên và đánh dấu, ở cả dòng thêm vào trang mục lục', () => {
    const plan = buildLessonFiles([choice({ next: 'chạy\u202e test' }), choice({ title: 'Sạch' }, { key: 'n2' })], [], STAMP);
    expect(plan.files.map((f) => [f.path.slice(14), f.hidden])).toEqual([['lesson-moc.md', true], ['refresh-token-phai-di-qua-tokenservice.md', true], ['sach.md', false]]);
    expect(text(plan, 'refresh-token-phai-di-qua-tokenservice')).toContain('\u202e');
  });

  it('dấu mở chú thích, khối code, khối HTML trong ghi nhớ chỉ còn là chữ, không nuốt phần sau của file', () => {
    const plan = buildLessonFiles([choice({ what: 'Lỗi:\n<!-- bỏ\n  ```ts\nconst a = `x`;\n~~~\n<details>\na < b <!-- c -->', why: '[[khong-co|<!--]] x', next: '<!-- y --> gọi lại' }, { id: 'tho' })], [], STAMP);
    expect(text(plan, 'tho')).toContain(['**Chuyện gì:** Lỗi:', '\\<!-- bỏ', '  \\`\\`\\`ts', 'const a = `x`;', '\\~\\~\\~', '\\<details>', 'a < b \\<!-- c -->', '', '**Vì sao:** \\<!-- x', '', '**Lần sau làm gì:** \\<!-- y --> gọi lại', ''].join('\n'));
    expect(text(plan, 'lesson-moc')).toContain('- [[tho]] — \\<!-- y --> gọi lại');
    expect(plan.bodyBytes.n1).toBe(Buffer.byteLength(text(plan, 'tho').split('---\n')[2]?.trim() ?? ''));
  });

  it('thiếu ô, thiếu nguồn, có chuỗi trông như khoá → báo, không có file', () => {
    const codes = (over: Partial<LessonNote>) => { const p = buildLessonFiles([choice(over)], [], STAMP); return [p.files.length, p.issues.map((i) => i.field ?? i.code)]; };
    expect(codes({ why: ' ', next: '' })).toEqual([0, ['why', 'next', 'no_summary']]);
    const token = `ghp_${'a1B2'.repeat(9)}`;
    expect(redactSecrets(token)).not.toBe(token);
    expect(codes({ what: token })).toEqual([0, ['secret']]);
  });
});

describe('AC-15-42: nguồn của ghi nhớ gõ tay', () => {
  const repo = { remote: 'git@github.com:o/r.git', files: ['src/auth/token.ts', 'docs/auth.md'] };
  const plan = (over: Partial<LessonNote>, source?: string, stamp: LessonStamp = { ...STAMP, repo }) => buildLessonFiles([choice({ sources: [], ...over }, { id: 'tay', ...fromEdit(source === undefined ? null : { source }) })], [], stamp);
  const sources = (p: LessonPlan) => { const r = parseEntry('.aidev/memory/tay.md', text(p, 'tay')); return 'entry' in r ? r.entry.frontmatter.sources : p.issues.map((i) => i.code); };

  it('có đường dẫn trong repo → đường dẫn đó là nguồn, file vẫn đúng định dạng của kho', async () => {
    const p = plan({});
    expect(sources(p)).toEqual([{ doc: 'src/auth/token.ts' }]);
    expect((await applied([], p)).lint).toEqual([]);
  });

  it('đường dẫn của ghi nhớ không có ở commit base thì không làm nguồn; mẫu `/**` lấy thư mục', () => {
    expect(sources(plan({ paths: ['src/da-xoa.ts', 'docs/auth.md'] }))).toEqual([{ doc: 'docs/auth.md' }]);
    expect(sources(plan({ paths: ['src/da-xoa.ts', 'src/khac/**'] }))).toEqual(['no_source']);
    for (const p of ['src/auth/**/*.ts', 'src/auth/*.ts', 'src/auth/to*/x.ts', 'src/auth/**', 'src/auth/', 'src/auth//', 'src/auth/*', 'src/auth/**/*']) expect(sources(plan({ paths: [p] })), p).toEqual([{ doc: 'src/auth' }]);
    const long = `${'a'.repeat(200)}/${'/*'.repeat(140)}`;
    expect([sources(plan({ paths: [long] })), sources(plan({ paths: [`${long}x`] }))]).toEqual([['no_source'], ['no_source']]);
  });

  it('không có gì → báo đúng bài học còn thiếu, bài học khác vẫn dựng; đường dẫn không dùng được thì coi như không có', () => {
    expect([sources(plan({ paths: [] })), sources(plan({ paths: ['../x', '/etc/x'] }))]).toEqual([['no_source'], ['no_source']]);
    const two = buildLessonFiles([choice({ sources: [], paths: [] }), choice({ title: 'Mục khác' }, { key: 'n2' })], [], STAMP);
    expect([two.issues, [...new Set(two.files.flatMap((f) => f.keys))]]).toEqual([[{ key: 'n1', code: 'no_source' }], ['n2']]);
  });

  it('người chốt thêm link PR hoặc đường dẫn → tạo được; link chỉ còn số PR, không có địa chỉ nào trong file', () => {
    for (const link of ['https://github.com/o/r/pull/812', ' https://github.com/O/R/pull/812/files?x=1#y ']) {
      const p = plan({ paths: [] }, link);
      expect(sources(p)).toEqual([{ pr: 812 }]);
      expect(text(p, 'tay')).not.toContain('http');
    }
    expect([sources(plan({ paths: [] }, 'docs\\auth.md')), sources(plan({ paths: [] }, 'src/auth/'))]).toEqual([[{ doc: 'docs/auth.md' }], [{ doc: 'src/auth' }]]);
    expect(sources(plan({ sources: NOTE.sources }, 'docs/auth.md'))).toEqual([...NOTE.sources, { doc: 'docs/auth.md' }]);
    expect(sources(plan({ paths: [] }, 'https://gitlab.com/a/b/c/-/merge_requests/7', STAMP))).toEqual([{ pr: 7 }]);
  });

  it('chữ gõ thêm không phải link PR của repo này hay đường dẫn có trong repo → báo, không tự bỏ qua', () => {
    for (const bad of ['https://example.com/a', 'http://github.com/o/r/pull/1', 'https://github.com/khac/r/pull/1', 'https://github.com/o/r/pull/0', 'https://a:b@github.com/o/r/pull/1', 'docs/khong-co.md', '../docs/auth.md', '/etc/x', 'file:///etc/x']) {
      expect(sources(plan({}, bad)), bad).toEqual(['bad_source']);
    }
  });
});

it('phần sửa ở màn xem trước (`MemoryLessonEdit`) đổi thành lựa chọn của bộ dựng', () => {
  expect(fromEdit({ id: 'moi', type: 'howto', summary: 'x', target: { action: 'supersede', id: 'luat-cu' }, source: 'docs/auth.md' }))
    .toEqual({ id: 'moi', type: 'howto', summary: 'x', action: { kind: 'supersede', id: 'luat-cu' }, source: 'docs/auth.md' });
  expect(fromEdit(null)).toEqual({});
});

describe('mục đã có', () => {
  it('thay thế: mục mới ghi `supersedes`, mục cũ chỉ đổi đúng dòng `status`', async () => {
    const plan = buildLessonFiles([choice({}, { id: 'luat-moi', action: { kind: 'supersede', id: 'luat-cu' }, conflicts: ['luat-cu'] })], STORE, STAMP);
    expect(text(plan, 'luat-cu')).toBe(OLD.text.replace('status: active   # còn dùng', 'status: superseded'));
    expect(text(plan, 'luat-moi')).toContain('supersedes:\n  - luat-cu\n');
    expect(text(plan, 'luat-moi')).toContain('> ⚠ Mâu thuẫn: có thể trái với [[luat-cu]].');
    expect(plan.files.map((f) => f.hidden)).toEqual(plan.files.map(() => false));
    expect((await applied(STORE, plan)).lint).toEqual([]);
  });

  it('đánh dấu bỏ: chỉ đổi mục cũ, kể cả file CRLF không có dòng `status`', () => {
    const crlf = { ...OLD, text: OLD.text.replace(/status:.*\n/, '').replaceAll('\n', '\r\n') };
    const plan = buildLessonFiles([choice({ why: '' }, { action: { kind: 'deprecate', id: 'luat-cu' } })], [AUTH, crlf], STAMP);
    expect([plan.issues, plan.files.length]).toEqual([[], 1]);
    expect(text(plan, 'luat-cu')).toBe(crlf.text.replace('created: 2026-01-01\r\n', 'created: 2026-01-01\r\nstatus: deprecated\r\n'));
  });

  it('cập nhật: giữ `id`, chỗ đặt, ngày tạo, nguồn cũ; không thêm dòng thứ hai vào trang mục lục', () => {
    const sub = { ...OLD, path: '.aidev/memory/auth/luat-cu.md' };
    const plan = buildLessonFiles([choice({ sources: [], paths: [] }, { action: { kind: 'update', id: 'luat-cu' } })], [AUTH, sub], STAMP);
    expect(plan.issues).toEqual([]);
    expect(plan.files.map((f) => [f.path, f.before])).toEqual([[sub.path, sub.text]]);
    expect(text(plan, 'luat-cu')).toMatch(/id: luat-cu\n[\s\S]*pr: 7\ncreated: 2026-01-01\nupdated: 2027-01-02/);
  });

  it('cập nhật: không chọn loại thì giữ loại cũ; mục đã đầy thì nói bỏ bao nhiêu giá trị', () => {
    const list = (n: number, f: (i: number) => string) => `[${Array.from({ length: n }, (_, i) => f(i)).join(', ')}]`;
    const old = file('day', ['title: Đầy', 'summary: x', 'type: decision', 'sources: [{ pr: 7 }]', 'created: 2026-01-01', `tags: ${list(10, (i) => `t${i}`)}`, `paths: ${list(20, (i) => `src/f${i}.ts`)}`], 'x');
    const act = (type?: 'howto') => buildLessonFiles([choice({}, { type, action: { kind: 'update', id: 'day' } })], [AUTH, old], STAMP);
    expect([/type: (\w+)/.exec(text(act(), 'day'))?.[1], /type: (\w+)/.exec(text(act('howto'), 'day'))?.[1]]).toEqual(['decision', 'howto']);
    expect([act().issues, act().cuts]).toEqual([[], [{ key: 'n1', field: 'tags', count: 2 }, { key: 'n1', field: 'paths', count: 1 }]]);
    expect(buildLessonFiles([choice()], STORE, STAMP).cuts).toEqual([]);
    // Mục đã đủ 50 nguồn: thêm một nguồn mới thì bỏ nguồn cũ nhất và nói đã bỏ một.
    const many = file('nguon', ['title: Nguồn', 'summary: x', 'type: howto', 'created: 2026-01-01', `sources: ${list(50, (i) => `{ pr: ${i + 1} }`)}`], 'x');
    const plan = buildLessonFiles([choice({}, { action: { kind: 'update', id: 'nguon' } })], [AUTH, many], STAMP);
    const kept = parseEntry(many.path, text(plan, 'nguon'));
    expect(plan.cuts).toEqual([{ key: 'n1', field: 'sources', count: 1 }]);
    expect('entry' in kept && [kept.entry.frontmatter.sources?.length, kept.entry.frontmatter.sources?.[0], kept.entry.frontmatter.sources?.at(-1)]).toEqual([50, { pr: 2 }, NOTE.sources[0]]);
  });

  it('mục đích không có, là trang mục lục, hoặc hai bài học cùng nhắm → báo', () => {
    const act = (id: string, key = 'n1') => choice({}, { key, action: { kind: 'update', id } });
    expect(buildLessonFiles([act('khong-co')], STORE, STAMP).issues).toEqual([{ key: 'n1', code: 'target_missing' }]);
    expect(buildLessonFiles([act('auth-moc')], STORE, STAMP).issues).toEqual([{ key: 'n1', code: 'target_missing' }]);
    expect(buildLessonFiles([act('luat-cu'), act('luat-cu', 'n2')], STORE, STAMP)).toMatchObject({ files: [], issues: [{ code: 'target_conflict' }, { code: 'target_conflict' }] });
  });
});

describe('trang mục lục', () => {
  const full = (id: string, paths = '') => file(id, ['title: Đầy', 'summary: x', 'type: moc', ...(paths ? [`paths: [${paths}]`] : [])], `- ${'x'.repeat(8150)}`);

  it('trang khớp đã đầy 8 KB → `lesson-moc`; trang này cũng đầy → `lesson-moc-2`', () => {
    const plan = buildLessonFiles([choice()], [full('auth-moc', 'src/auth/**'), full('lesson-moc')], STAMP);
    expect(plan.files.map((f) => f.path.slice(14))).toEqual(['lesson-moc-2.md', 'refresh-token-phai-di-qua-tokenservice.md']);
    expect(text(plan, 'lesson-moc-2')).toContain('title: Bài học của nhóm 2');
  });

  it('trang đã bỏ thì không nhận thêm dòng; hai trang trỏ vòng nhau thì vẫn có đúng một trang nhận', () => {
    const retired = { ...AUTH, text: AUTH.text.replace('type: moc', 'type: moc\nstatus: deprecated') };
    const gone = file('lesson-moc', ['title: Bỏ', 'summary: x', 'type: moc', 'status: deprecated'], 'x');
    expect(buildLessonFiles([choice()], [retired, gone, OLD], STAMP).files.map((f) => f.path.slice(14))).toEqual(['lesson-moc-2.md', 'refresh-token-phai-di-qua-tokenservice.md']);
    const moc = (id: string, to: string) => file(id, [`title: ${id}`, 'summary: x', 'type: moc', 'paths: [src/**]'], `- [[${to}]] — x`);
    expect(buildLessonFiles([choice()], [moc('trang-b', 'trang-a'), moc('trang-a', 'trang-b')], STAMP).files.map((f) => f.path.slice(14))).toEqual(['refresh-token-phai-di-qua-tokenservice.md', 'trang-a.md']);
  });

  it('trang mẹ dẫn tới trang con cùng khớp → chỉ thêm vào trang con; hai trang không liên quan → thêm cả hai', async () => {
    const top = file('tat-ca', ['title: Tất cả', 'summary: x', 'type: moc', 'paths: [src/**]'], '- [[auth-moc]] — Xác thực');
    expect(buildLessonFiles([choice()], [...STORE, top], STAMP).files.map((f) => f.path.slice(14))).toEqual(['auth-moc.md', 'refresh-token-phai-di-qua-tokenservice.md']);
    const apart = { ...top, text: top.text.replace('- [[auth-moc]] — Xác thực', 'Chưa có gì.') };
    const plan = buildLessonFiles([choice()], [...STORE, apart], STAMP);
    expect(text(plan, 'tat-ca')).toBe(apart.text.replace('Chưa có gì.\n', 'Chưa có gì.\n\n- [[refresh-token-phai-di-qua-tokenservice]] — Luôn gọi qua TokenService.\n'));
    expect((await applied([...STORE, apart], plan)).lint.filter((i) => i.code === 'moc_missing_entry')).toEqual([]);
  });
});
