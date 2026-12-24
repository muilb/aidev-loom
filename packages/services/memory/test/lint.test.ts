// Lint tất định của kho memory (T-15-13; F15 R21) trên hàm thuần; git thật ở packages/engine-host/test/memory-lint.test.ts.
import { type MemoryLintIssue, MemoryLintIssueSchema } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { lintMemory, lintStore } from '../src/lint.ts';
import { createTeamSource, MEMORY_STORE_LIMITS, type MemoryTree } from '../src/index.ts';

const DIR = '.aidev/memory/';
const HASH = 'a'.repeat(40);
const AT = { root: '/r', configSha: 'c'.repeat(40) };
// Ghép lúc chạy để secret-scan không báo nhầm.
const GHP = ['ghp', 'Q7'.repeat(18)].join('_');

interface Seed { type?: string; title?: string; status?: string; paths?: string[]; related?: string[]; supersedes?: string[]; body?: string; dir?: string }
const file = (id: string, o: Seed = {}) => ({
  path: `${DIR}${o.dir ?? ''}${id}.md`,
  text: `---\nid: ${id}\ntitle: ${JSON.stringify(o.title ?? `T ${id}`)}\nsummary: S\ntype: ${o.type ?? 'pitfall'}\nstatus: ${o.status ?? 'active'}\npaths: ${JSON.stringify(o.paths ?? [])}\nrelated: ${JSON.stringify(o.related ?? [])}\nsupersedes: ${JSON.stringify(o.supersedes ?? [])}\n${o.type === 'moc' ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? ''}\n`,
});
const moc = (id: string, ids: string[], o: Seed = {}) => file(id, { type: 'moc', body: ids.map((i) => `- [[${i}]] — x`).join('\n'), ...o });

const teamOf = (tree: MemoryTree) => createTeamSource({ reader: { treeHash: () => Promise.resolve(HASH), read: () => Promise.resolve(tree) } });

/** Lint đủ đường `team` → lint; `repo` = file ngoài kho. */
async function lint(files: { path: string; text: string }[], repo: string[] = [], maxWork?: number): Promise<MemoryLintIssue[]> {
  const memory = await teamOf({ files, skipped: [] }).inspect(AT);
  const issues = await lintMemory(memory, [...files.map((f) => f.path), ...repo], maxWork);
  expect(issues.map((i) => MemoryLintIssueSchema.parse(i))).toEqual(issues);
  return issues;
}
const short = (issues: MemoryLintIssue[]) => issues.map((i) => [i.severity, i.code, i.unitId, i.field]);
const only = (issues: MemoryLintIssue[], code: MemoryLintIssue['code']) => issues.filter((i) => i.code === code);

describe('service-memory — lint: lỗi (T-15-13)', () => {
  it('AC-15-28: link `[[khong-ton-tai]]` trong thân, `related`, `supersedes` → lỗi, mỗi trường một lỗi nêu id; link đúng thì không', async () => {
    const issues = await lint([
      file('goc', { body: 'Xem [[khong-ton-tai]], [[ban]] và [[khac-nua|bí danh]]. `[[trong-code]]`', related: ['mat-roi', 'ban'], supersedes: ['cu-roi'] }),
      file('ban'),
      // File cùng tên ở ngoài kho không phải mục.
    ], ['docs/khong-ton-tai.md', '.aidev/khac-nua.md']);
    expect(issues.map((i) => [i.severity, i.code, i.file, i.unitId, i.field, i.message])).toEqual([
      ['error', 'broken_link', `${DIR}goc.md`, 'goc', 'body', 'Trỏ tới mục không có trong kho: khong-ton-tai, khac-nua'],
      ['error', 'broken_link', `${DIR}goc.md`, 'goc', 'related', 'Trỏ tới mục không có trong kho: mat-roi'],
      ['error', 'broken_link', `${DIR}goc.md`, 'goc', 'supersedes', 'Trỏ tới mục không có trong kho: cu-roi'],
    ]);
  });

  it('AC-15-04 (lint): mục sai định dạng và `id` trùng → lỗi; link tới chúng không bị báo hỏng, vì file có trong kho và đã có lỗi riêng', async () => {
    const bad = { path: `${DIR}xau.md`, text: '---\nid: xau\ntitle: t\nsummary: "a\\nb"\ntype: pitfall\n---\n' };
    const issues = await lint([file('goc', { body: '[[xau]] [[dup]]' }), bad, file('dup', { dir: 'a/' }), file('dup', { dir: 'b/' })]);
    expect(issues.map((i) => [i.severity, i.code, i.file, i.field])).toEqual([
      ['error', 'duplicate_id', `${DIR}a/dup.md`, 'id'], ['error', 'duplicate_id', `${DIR}b/dup.md`, 'id'],
      ['error', 'invalid_format', `${DIR}xau.md`, 'sources'], ['error', 'invalid_format', `${DIR}xau.md`, 'summary'],
    ]);
  });

  it('F15 R21: `supersedes` thành vòng (tự trỏ, hai mục, vòng dài, hai vòng dính nhau) → lỗi; chuỗi và hình thoi không phải vòng', async () => {
    const s = (id: string, ...supersedes: string[]) => file(id, { supersedes });
    const cycles = async (...f: { path: string; text: string }[]) => only(await lint(f), 'supersedes_cycle').map((i) => [i.severity, i.unitId, i.field, i.message]);
    expect(await cycles(s('aaa', 'bbb', 'ccc'), s('bbb', 'ddd'), s('ccc', 'ddd'), s('ddd'))).toEqual([]);
    expect(await cycles(s('aaa', 'aaa'))).toEqual([['error', 'aaa', 'supersedes', 'Thành vòng: aaa → aaa']]);
    expect(await cycles(s('aaa', 'bbb'), s('bbb', 'aaa'))).toEqual([['error', 'bbb', 'supersedes', 'Thành vòng: aaa → bbb → aaa']]);
    // Mục dẫn vào vòng không nằm trong vòng.
    expect(await cycles(s('aaa', 'bbb'), s('bbb', 'ccc'), s('ccc', 'ddd'), s('ddd', 'bbb'))).toEqual([['error', 'ddd', 'supersedes', 'Thành vòng: bbb → ccc → ddd → bbb']]);
    // Vòng thứ hai trỏ sang vòng thứ nhất vẫn được báo.
    expect((await cycles(s('aaa', 'bbb'), s('bbb', 'aaa'), s('ccc', 'aaa', 'ddd'), s('ddd', 'ccc'))).map((c) => c[3])).toEqual(['Thành vòng: aaa → bbb → aaa', 'Thành vòng: ccc → ddd → ccc']);
    const long = Array.from({ length: 1000 }, (_, i) => s(`m${i}x`, `m${(i + 1) % 1000}x`));
    expect(await cycles(...long)).toHaveLength(1);
  });
});

describe('service-memory — lint: `supersedes` dựng khéo (T-15-13)', () => {
  it('F15 R21: 2^16 đường đi qua 32 mục → mỗi mục chỉ được duyệt một lần', async () => {
    // Đếm số lần đọc thay vì đo giờ; cỡ này để bản duyệt lại mọi đường vẫn chạy xong và làm test đỏ, không treo.
    const levels = 16;
    const id = (level: number, side: string) => `t${level}-${side}`;
    const files = Array.from({ length: levels }, (_, k) => ['a', 'b'].map((x) => file(id(k, x), { supersedes: k === levels - 1 ? [] : [id(k + 1, 'a'), id(k + 1, 'b')] }))).flat();
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    let reads = 0;
    for (const { frontmatter } of memory.entries) {
      const value = frontmatter.supersedes;
      Object.defineProperty(frontmatter, 'supersedes', { get: () => (reads++, value) });
    }
    expect(only(await lintMemory(memory, files.map((f) => f.path)), 'supersedes_cycle')).toEqual([]);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(3 * files.length);
  });
});

describe('service-memory — lint: cảnh báo (T-15-13)', () => {
  it('AC-15-28: mục không có MOC và không có liên kết → cảnh báo mồ côi; link vào, link ra, hay thuộc MOC thì không', async () => {
    const issues = await lint([file('mot-minh'), file('di-ra', { body: '[[den-noi]]' }), file('den-noi'), moc('muc-luc', ['trong-moc']), file('trong-moc'), file('link-hong', { body: '[[khong-co]]' })]);
    expect(short(issues)).toEqual([
      ['error', 'broken_link', 'link-hong', 'body'], ['warning', 'orphan', 'link-hong', null], ['warning', 'orphan', 'mot-minh', null],
    ]);
  });

  it('F15 R21: glob trong `paths` không khớp file nào của commit → cảnh báo nêu đúng glob đó; mục không có `paths` thì không', async () => {
    const issues = await lint([file('goc', { related: ['ban'], paths: ['src/auth/**', 'src/mat/**', 'cu.ts'] }), file('ban')], ['src/auth/token.ts', 'README.md']);
    expect(issues.map((i) => [i.severity, i.code, i.unitId, i.field, i.message])).toEqual([
      ['warning', 'paths_no_match', 'goc', 'paths', 'Không khớp file nào ở commit này (glob chỉ có *, **, ?): src/mat/**, cu.ts'],
    ]);
  });

  it('AC-15-28 (T-15-20): mục `deprecated` / `superseded` không bị cảnh báo mồ côi hay `paths` không khớp; `supersedes` tính là liên kết', async () => {
    const issues = await lint([
      file('bo-roi', { status: 'deprecated', paths: ['mat/**'], related: ['nho-bo-roi'] }), file('nho-bo-roi'), file('da-thay', { status: 'superseded', paths: ['cu.ts'] }),
      moc('moc-cu', [], { status: 'deprecated', paths: ['khong/**'] }),
      // Mục cũ quên đổi `status` vẫn không mồ côi khi chỉ mục mới trỏ tới qua `supersedes`; mục mới cũng có liên kết.
      file('moi', { supersedes: ['cu-roi'] }), file('cu-roi'),
      // Mục `active` vẫn bị báo như cũ; `supersedes` tới mục không có hay tới chính nó không phải liên kết.
      file('con-song', { paths: ['mat/**', 'a.ts'] }), file('thay-mat', { supersedes: ['khong-co'] }), file('tu-thay', { supersedes: ['tu-thay'] }),
    ], ['a.ts']);
    expect(issues.map((i) => [i.severity, i.code, i.unitId, i.field])).toEqual([
      ['error', 'broken_link', 'thay-mat', 'supersedes'], ['error', 'supersedes_cycle', 'tu-thay', 'supersedes'],
      ['warning', 'orphan', 'con-song', null], ['warning', 'paths_no_match', 'con-song', 'paths'], ['warning', 'orphan', 'thay-mat', null], ['warning', 'orphan', 'tu-thay', null],
    ]);
    expect(only(issues, 'paths_no_match')[0]?.message).toBe('Không khớp file nào ở commit này (glob chỉ có *, **, ?): mat/**');
  });

  it('F15 R16, R21: MOC thiếu mục có `paths` thuộc module → một cảnh báo ở MOC; MOC con, mục rộng hơn module, mục đã bỏ không tính', async () => {
    const repo = ['src/auth/token.ts', 'src/auth/web/login.ts', 'src/api/client.ts'];
    const gaps = async (...f: { path: string; text: string }[]) => (await lint(f, repo)).filter((i) => i.severity === 'error' || i.code === 'moc_missing_entry').map((i) => [i.severity, i.unitId, i.field, i.message]);
    const entry = (id: string, ...paths: string[]) => file(id, { paths });
    const auth = (ids: string[], o: Seed = {}) => moc('auth-moc', ids, { paths: ['src/auth/**'], ...o });
    const thieu = (n: number, ids: string) => ['warning', 'auth-moc', 'body', `Chưa liệt kê ${n} mục có paths thuộc module: ${ids}`];
    expect(await gaps(auth(['da-co']), entry('da-co', 'src/auth/token.ts'), entry('zz-thieu', 'src/api/client.ts', 'src/auth/web/*'), entry('aa-thieu', 'src/auth/**'), entry('ngoai', 'src/api/**'), entry('rong', 'src/**'), entry('khong-paths')))
      .toEqual([thieu(2, 'aa-thieu, zz-thieu')]);
    // Liệt kê qua MOC con thì đủ, kể cả khi hai MOC trỏ vòng vào nhau.
    expect(await gaps(auth(['web-moc']), moc('web-moc', ['login', 'auth-moc'], { paths: ['src/auth/web/**'] }), entry('login', 'src/auth/web/login.ts'))).toEqual([]);
    // MOC khác nằm trong module không phải mục phải liệt kê.
    expect(await gaps(auth([]), moc('web-moc', [], { paths: ['src/auth/web/**'] }))).toEqual([]);
    // Đi qua mục thường thì không tính là được liệt kê.
    expect(await gaps(auth(['da-co']), file('da-co', { related: ['login'] }), entry('login', 'src/auth/web/login.ts'))).toEqual([thieu(1, 'login')]);
    expect(await gaps(auth([]), file('bo-roi', { paths: ['src/auth/**'], status: 'deprecated' }))).toEqual([]);
    expect(await gaps(auth([], { status: 'superseded' }), entry('login', 'src/auth/web/login.ts'))).toEqual([]);
    expect(await gaps(auth([], { paths: [] }), entry('login', 'src/auth/web/login.ts'))).toEqual([]);
  });

  it('F15 R21: hai mục `active` cùng `title` → cảnh báo ở từng mục; mục đã thay thế không tính', async () => {
    const t = (id: string, title: string, status = 'active') => file(id, { title, status, related: ['goc'] });
    const issues = await lint([file('goc'), t('mot', 'Tiêu đề'), t('hai', 'Tiêu đề'.normalize('NFD')), t('cu', 'Tiêu đề', 'superseded'), t('khac', 'Khác'), t('khac-cu', 'Khác', 'deprecated')]);
    expect(issues.map((i) => [i.code, i.severity, i.unitId])).toEqual([['invalid_format', 'error', null], ['duplicate_title', 'warning', 'hai'], ['duplicate_title', 'warning', 'mot']]);
    expect(issues[1]?.message).toBe('Cùng title với 1 mục active khác, trong nhóm: hai, mot');
  });
});

describe('service-memory — lint: đầu ra và kho xấu (T-15-13)', () => {
  it('F15 R21: kết quả không phụ thuộc thứ tự file; lỗi đứng trước cảnh báo rồi theo đường dẫn; kho đúng → rỗng', async () => {
    const files = [
      file('zeta', { body: '[[mat]]', supersedes: ['alpha'] }), file('alpha', { supersedes: ['zeta'], paths: ['khong/co'] }), file('beta', { title: 'Trùng' }), file('gamma', { title: 'Trùng' }),
      moc('muc-luc', ['alpha'], { paths: ['khong/**'] }), file('delta', { paths: ['khong/x'] }), { path: `${DIR}hong.md`, text: 'x' },
    ];
    const want = await lint(files, ['a.ts']);
    expect(new Set(want.map((i) => i.code))).toEqual(new Set(['invalid_format', 'broken_link', 'supersedes_cycle', 'orphan', 'paths_no_match', 'duplicate_title', 'moc_missing_entry']));
    expect(want.map((i) => i.severity)).toEqual([...want.map((i) => i.severity)].sort());
    for (const order of [[...files].reverse(), [...files.slice(3), ...files.slice(0, 3)]]) expect(await lint(order, ['a.ts'])).toEqual(want);
    expect(await lint([moc('muc-luc', ['tot'], { paths: ['a.ts'] }), file('tot', { paths: ['a.ts'] })], ['a.ts'])).toEqual([]);
  });

  it('AC-15-28: chữ của mục trong thông báo đã che secret, không có ký tự điều khiển / đảo chiều; nhiều id thì nêu 5, đếm phần còn lại', async () => {
    const issues = await lint([
      file('goc', { body: `[[${GHP}]] [[a\u001b[31m\u202eb\u200b\u0085c]] [[\u200b]]`, related: ['ban'], paths: [`src/${GHP}/*`, 'x\u001b]0;t\u0007\u2066y'] }), file('ban'),
      file('nhieu', { related: ['ban'], body: Array.from({ length: 8 }, (_, i) => `[[khong-${i}]]`).join(' ') }),
      { path: `${DIR}${GHP}z.md`, text: 'x' },
    ]);
    const text = JSON.stringify(issues);
    expect(text).not.toContain('Q7Q7');
    // JSON.stringify thoát ký tự < 0x20 nên phải kiểm trên từng chuỗi.
    for (const i of issues) expect(`${i.file}${i.message}`).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(issues.map((i) => i.message)).toContain('Trỏ tới mục không có trong kho: [REDACTED], abc, (ký tự ẩn)');
    expect(issues.map((i) => i.message)).toContain('Trỏ tới mục không có trong kho: khong-0, khong-1, khong-2, khong-3, khong-4 và 3 mục khác');
    expect(issues.map((i) => i.file)).toContain(`${DIR}[REDACTED].md`);
  });

  it('AC-15-28: `id` trông như khoá không lộ ở `unitId`', async () => {
    const id = `sk-ant-${'q7'.repeat(12)}`;
    const issues = await lint([file(id)]);
    expect(only(issues, 'orphan')).toMatchObject([{ unitId: null, file: `${DIR}[REDACTED].md` }]);
    expect(JSON.stringify(issues)).not.toContain('q7q7');
  });

  it('F15 R21: glob dựng khéo → dừng sau số bước cố định, báo lỗi chưa kiểm được thay vì sạch; các phép kiểm khác vẫn chạy', async () => {
    // Tên file cùng chữ cuối `b` để qua phép lọc nhanh; không file nào có `c` nên không glob nào khớp.
    const evil = (i: number) => `${'*a'.repeat(60)}${i}*c*b`;
    const files = [moc('muc-luc', [], { paths: ['**/x/**/y/**/z'] }), file('doc', { paths: Array.from({ length: 20 }, (_, i) => evil(i)), body: '[[khong-co]]' })];
    const repo = Array.from({ length: 1000 }, (_, i) => `${'a'.repeat(200)}${i}b`);
    let turns = 0;
    let done = false;
    const count = () => void (done || (turns++, setImmediate(count)));
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    setImmediate(count);
    const full = await lintMemory(memory, repo);
    done = true;
    expect(full.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(['broken_link']);
    // Có nhường event loop giữa chừng.
    expect(turns).toBeGreaterThan(5);
    const capped = await lint(files, repo, 1000);
    expect(capped.filter((i) => i.severity === 'error').map((i) => [i.code, i.file, i.field, i.message])).toEqual([
      ['invalid_format', '.aidev/memory', 'paths', 'Chưa kiểm được `paths` có khớp file nào: `paths` của kho có quá nhiều glob hoặc glob quá phức tạp'],
      ['broken_link', `${DIR}doc.md`, 'body', 'Trỏ tới mục không có trong kho: khong-co'],
    ]);
    const mocs = await lint([...Array.from({ length: 20 }, (_, i) => moc(`moc-${i}`, [], { paths: ['a/**'] })), ...Array.from({ length: 20 }, (_, i) => file(`muc-${i}`, { paths: ['b'] }))], ['b'], 300);
    expect(mocs.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([expect.stringContaining('Chưa kiểm được trang mục lục thiếu mục nào')]);
  }, 30_000);

  it('F15 R21: hàng triệu cặp glob dài của MOC và mục → chạy xong trong hạn, vẫn nhường event loop', async () => {
    const globs = (first: string, i: number) => Array.from({ length: 20 }, (_, j) => `${first}${'/x'.repeat(230)}${i}-${j}`);
    const files = [...Array.from({ length: 120 }, (_, i) => moc(`moc-${i}`, [], { paths: globs('a', i) })), ...Array.from({ length: 120 }, (_, i) => file(`muc-${i}`, { paths: globs('b', i) }))];
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    const start = performance.now();
    expect(only(await lintMemory(memory, []), 'invalid_format')).toEqual([]);
    const ms = performance.now() - start;
    console.log(`lint 5,8 triệu cặp glob: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(10_000);
  }, 60_000);

  it('AC-15-28 (T-15-22): repo 100 000 file, 21 glob `**/*.ext` không khớp → kiểm xong trong trần bước, cảnh báo đúng từng glob', async () => {
    const exts = ['ts', 'tsx', 'js', 'json', 'md', 'css', 'go', 'py'];
    const repo = Array.from({ length: 100_000 }, (_, i) => `packages/p${i % 40}/src/m${i % 300}/session-header-component-${i}${i % 3 ? '.test' : ''}.${exts[i % 8]}`);
    const missing = ['rs', 'java', 'kt', 'swift', 'rb', 'php', 'cs', 'cpp', 'c', 'h', 'scala', 'lua', 'dart', 'ex', 'erl', 'hs', 'ml', 'clj', 'vue', 'svelte', 'sql'].map((e) => `**/*.${e}`);
    const issues = await lint([file('mot', { paths: [...missing.slice(0, 20)], related: ['hai'] }), file('hai', { paths: [missing[20] as string, '**/*.tsx', '**/m7/*-7.test.py'] })], repo);
    expect(issues.map((i) => [i.severity, i.code, i.unitId, i.message.slice(0, 66)])).toEqual([
      ['warning', 'paths_no_match', 'hai', 'Không khớp file nào ở commit này (glob chỉ có *, **, ?): **/*.sql'],
      ['warning', 'paths_no_match', 'mot', 'Không khớp file nào ở commit này (glob chỉ có *, **, ?): **/*.rs, '],
    ]);
  }, 30_000);

  it('F15 R21: kho 1 000 mục, repo 20 000 file → lint dưới 5 s (đo: vài trăm ms)', async () => {
    const n = 1000;
    const files = [
      ...Array.from({ length: 50 }, (_, k) => moc(`moc-${k}`, Array.from({ length: n / 50 }, (_, j) => `muc-${k + j * 50}`), { paths: [`src/m${k}/**`] })),
      ...Array.from({ length: n }, (_, i) => file(`muc-${i}`, { paths: [`src/m${i % 50}/**`, `**/f${i}.ts`, `src/m${i % 50}/*/f${i}.*`], related: [`muc-${(i + 1) % n}`] })),
    ];
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    const repo = Array.from({ length: 20_000 }, (_, i) => `src/m${i % 50}/s${i % 7}/f${i}.ts`);
    const start = performance.now();
    expect(await lintMemory(memory, repo)).toEqual([]);
    const ms = performance.now() - start;
    console.log(`lint 1 000 mục / 20 000 file: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(5000);
  }, 60_000);

  it('F15 R18, R21: chưa có kho → `treeHash` null; kho quá trần → một lỗi có số đo; không đọc được kho hay danh sách file → ném', async () => {
    const files = vi.fn(() => Promise.resolve([]));
    const none = createTeamSource({ reader: { treeHash: () => Promise.resolve(null), read: () => Promise.reject(new Error('không gọi')) } });
    expect(await lintStore(none, files, AT)).toEqual({ treeHash: null, units: 0, issues: [] });
    expect(files).not.toHaveBeenCalled();
    const big = await lintStore(teamOf({ tooLarge: { files: MEMORY_STORE_LIMITS.maxFiles + 1, bytes: 1 } }), files, AT);
    expect(big).toMatchObject({ treeHash: HASH, units: 0, issues: [{ severity: 'error', code: 'invalid_format', file: '.aidev/memory' }] });
    const broken = createTeamSource({ reader: { treeHash: () => Promise.resolve(HASH), read: () => Promise.reject(new Error('git hỏng')) } });
    await expect(lintStore(broken, files, AT)).rejects.toThrow('git hỏng');
    await expect(lintStore(teamOf({ files: [], skipped: [] }), () => Promise.reject(new Error('mất danh sách')), AT)).rejects.toThrow('mất danh sách');
    expect(await lintStore(teamOf({ files: [file('goc')], skipped: [] }), files, AT)).toMatchObject({ units: 1, issues: [{ code: 'orphan' }] });
  });
});
