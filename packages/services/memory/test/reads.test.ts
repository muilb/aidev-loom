// Đo lần agent tự đọc kho memory (F15 R30, R31; T-15-12). Dạng kết quả của tool lấy từ Claude Code 2.x; `summary` là kết quả đã gộp
// khoảng trắng và cắt ở ~300 ký tự (02 §5). Kiểm trên file thật, bảng thật: engine-host/test/agent-memory.test.ts.
import { MemoryUsageRecordSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { estimateMemoryTokens } from '@aidev/service-memory-retrieval';
import { createReadMeter, type MemoryDb } from '../src/index.ts';

const md = (id: string, body: string, type = 'pitfall') => `---\nid: ${id}\ntitle: ${id}\nsummary: s\ntype: ${type}\nsources: [{ pr: 1 }]\n---\n${body}\n`;
const DIR = '.aidev/memory/';
const FILES: Record<string, string> = {
  [`${DIR}auth-token.md`]: md('auth-token', 'Refresh token phải qua TokenService\ndòng 9\ndòng 10'),
  [`${DIR}ui/ui-mau.md`]: md('ui-mau', 'Màu lấy từ bảng màu', 'howto'),
  [`${DIR}crlf.md`]: md('crlf', 'một\nhai').replaceAll('\n', '\r\n'),
  [`${DIR}hong.md`]: 'không có frontmatter\n',
};
type Row = { id: string; run: string; tier: string; unit: string; tokens: number; bytes: number; at: number };

function meter() {
  const rows: Row[] = [];
  const db = { prepare: () => ({ run: (id: string, run: string, tier: string, unit: string, tokens: number, bytes: number, at: number) => rows.push({ id, run, tier, unit, tokens, bytes, at }) }) } as unknown as MemoryDb;
  const asked: [string, string][] = [];
  let n = 0;
  const done = createReadMeter({
    db, now: () => 5, newId: () => `u${++n}`,
    file: (cwd, name) => {
      asked.push([cwd, name]);
      const path = name.replaceAll('\\', '/').replace(/^\/wt\//, '');
      return FILES[path] === undefined ? null : { path, text: FILES[path] };
    },
  });
  const use = (tool: string, input: unknown, summary = '1 --- 2 id: x') => {
    rows.length = 0;
    done('run-1', { tool, input, cwd: '/wt', summary });
    return rows.map((r) => [r.unit, r.bytes]);
  };
  return { rows, asked, use };
}
const size = (s: string) => Buffer.byteLength(s);

describe('service-memory — đo lần agent tự đọc (F15 R31, T-15-12)', () => {
  it('F15 R31: Read trúng mục → một dòng `kind: read` với byte và token ước lượng của cả file; tầng theo loại mục; đúng contract', () => {
    const m = meter();
    const text = FILES[`${DIR}auth-token.md`] ?? '';
    expect(m.use('Read', { file_path: '/wt/.aidev/memory/auth-token.md' })).toEqual([['auth-token', size(text)]]);
    expect(m.rows).toEqual([{ id: 'u1', run: 'run-1', tier: 'semantic', unit: 'auth-token', tokens: estimateMemoryTokens(text), bytes: size(text), at: 5 }]);
    expect(m.asked).toEqual([['/wt', '/wt/.aidev/memory/auth-token.md']]);
    expect(m.rows[0]?.tokens).toBeGreaterThan(0);
    m.use('Read', { file_path: `${DIR}ui/ui-mau.md` });
    expect(m.rows[0]).toMatchObject({ unit: 'ui-mau', tier: 'procedural' });
    const r = m.rows[0] as Row;
    expect(MemoryUsageRecordSchema.safeParse({
      kind: 'read', unitId: r.unit, scope: 'team', tier: r.tier, tokensEst: r.tokens, decisionId: null, strategy: null, mode: null, level: null, score: null, signals: [], reason: null, bytesRead: r.bytes,
    }).success).toBe(true);
  });

  it('F15 R31: Read theo khoảng dòng chỉ đếm phần đã đọc; tham số lạ → như không có; quá cuối file → không ghi', () => {
    const m = meter();
    const file_path = `${DIR}auth-token.md`;
    const all = size(FILES[file_path] ?? '');
    expect(m.use('Read', { file_path, offset: 9, limit: 1 })).toEqual([['auth-token', size('dòng 9')]]);
    expect(m.use('Read', { file_path, offset: 9 })).toEqual([['auth-token', size('dòng 9\ndòng 10\n')]]);
    expect(m.use('Read', { file_path, limit: 2 })).toEqual([['auth-token', size('---\nid: auth-token')]]);
    expect(m.use('Read', { file_path, offset: 0, limit: 0 })).toEqual([['auth-token', all]]);
    expect(m.use('Read', { file_path, offset: '9', limit: 1.5 })).toEqual([['auth-token', all]]);
    expect(m.use('Read', { file_path, offset: 500 })).toEqual([]);
  });

  it('file `\\r\\n` (git trên Windows đổi lúc checkout) ra cùng số byte và token với file `\\n`', () => {
    const m = meter();
    const file_path = `${DIR}crlf.md`;
    const text = md('crlf', 'một\nhai');
    expect(FILES[file_path]).toContain('\r\n');
    expect(m.use('Read', { file_path })).toEqual([['crlf', size(text)]]);
    expect(m.rows[0]?.tokens).toBe(estimateMemoryTokens(text));
    expect(m.use('Read', { file_path, offset: 9, limit: 1 })).toEqual([['crlf', size('hai')]]);
  });

  it('Read mà Claude Code trả "nội dung đã có trong phiên" → agent không nhận thêm chữ nào nên không ghi', () => {
    const m = meter();
    for (const s of ['File unchanged since last read. The content from the earlier Read…', 'Wasted call — file unchanged since your last Read.', '<system-reminder>This file is already in your context']) {
      expect(m.use('Read', { file_path: `${DIR}auth-token.md` }, s), s).toEqual([]);
    }
  });

  it('không ghi: file ngoài kho, mục sai định dạng (R18), tool khác, đầu vào lạ', () => {
    const m = meter();
    expect(m.use('Read', { file_path: 'src/a.ts' })).toEqual([]);
    expect(m.use('Read', { file_path: `${DIR}hong.md` })).toEqual([]);
    for (const input of [null, 'x', undefined, {}, { file_path: 3 }]) expect(m.use('Read', input)).toEqual([]);
    m.asked.length = 0;
    expect(m.use('Edit', { file_path: `${DIR}auth-token.md` })).toEqual([]);
    expect(m.use('Bash', { command: `cat ${DIR}auth-token.md` }, `${DIR}auth-token.md:1:x`)).toEqual([]);
    expect(m.asked).toEqual([]);
  });

  it('F15 R31: Grep ra danh sách file hay số lần trúng → mỗi mục trúng một dòng, đếm đoạn kết quả của nó; `\\` trên Windows', () => {
    const m = meter();
    const [a, b] = [`${DIR}auth-token.md`, `${DIR}ui/ui-mau.md`];
    expect(m.use('Grep', { pattern: 'token' }, `Found 3 files ${a} src/auth/token.ts ${b}`)).toEqual([['auth-token', size(`${a} src/auth/token.ts`)], ['ui-mau', size(b)]]);
    expect(m.use('Grep', { pattern: 'token', output_mode: 'count' }, `${a}:3 ${b}:1 Found 4 total occurrences across 2 files.`)[0]).toEqual(['auth-token', size(`${a}:3`)]);
    expect(m.use('Grep', { pattern: 'token' }, `Found 1 file ${a.replaceAll('/', '\\')}`)).toEqual([['auth-token', size(a)]]);
  });

  it('F15 R31: Grep ra nội dung → chỉ các dòng của mục đó, nhiều dòng cùng mục gộp một dòng ghi; dòng chỉ nhắc tới đường dẫn memory không phải là trúng', () => {
    const m = meter();
    const a = `${DIR}auth-token.md`;
    const [l1, l2] = [`${a}:7:Refresh token phải qua TokenService`, `${a}:8:dòng 9`];
    expect(m.use('Grep', { pattern: 'token', output_mode: 'content' }, `src/a.ts:3:token xem ${DIR}ui/ui-mau.md ${l1} src/b.ts:9:token ${l2}`)).toEqual([['auth-token', size(l1) + size(l2)]]);
    expect(m.rows[0]?.tokens).toBe(estimateMemoryTokens(l1 + l2));
  });

  it('Grep trong đúng một file memory: kết quả không nhắc tên file vẫn tính cho mục đó; không trúng gì → không ghi', () => {
    const m = meter();
    const path = `/wt/${DIR}auth-token.md`;
    expect(m.use('Grep', { pattern: 'token', path, output_mode: 'content' }, '7:Refresh token')).toEqual([['auth-token', size('7:Refresh token')]]);
    for (const none of ['No matches found', 'No files found', 'No matches found Found 0 total occurrences across 0 files.', 'No entries at this offset', '']) {
      expect(m.use('Grep', { pattern: 'zzz', path }, none), none).toEqual([]);
    }
    expect(m.use('Grep', { pattern: 'x', path: '/wt/src' }, '7:x')).toEqual([]);
  });
});
