// trace-check --feature và danh sách thử tay `manual-tests.md` (T-17-45). Tên test ở file này không ghi ID AC / INV: trace-check đọc
// cả file này và sẽ tính là đã phủ.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../trace-check.ts');
let root = '';

const write = (rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const run = (...args: string[]): { status: number | null; out: string } => {
  const r = spawnSync(process.execPath, [script, ...args, '--spec-dir', 'docs/v2'], { cwd: root, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
};
const tests = (...ids: string[]): void => write('a.test.ts', ids.map((id) => `it('${id}: x', () => {});`).join('\n'));
const manual = (...rows: string[]): void => write('docs/v2/manual-tests.md', ['# Thử tay', '', '| AC | Biên bản | Ngày | Phiên bản |', '|---|---|---|---|', ...rows, ''].join('\n'));
const RECORD = '[Thử hai máy](../plans/thu.md)';
const GOOD = `| AC-90-02 | ${RECORD} | 2026-12-30 | 0.9.0 |`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-feature-'));
  write('docs/v2/02-framework-spec.md', '| INV-01 | x |\n| INV-02 | x |\n');
  write('docs/v2/features/F90-a/spec.md', 'Trạng thái: approved   Phase: 3\n\n- AC-90-01 (INV-01, R2): a\n- AC-90-02: b\n');
  write('docs/v2/features/F91-b/spec.md', 'Trạng thái: approved   Phase: 3\n\n- AC-91-01: a\n');
  write('docs/plans/thu.md', '# Biên bản\n');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('trace-check --feature', () => {
  it('đòi mọi AC của tính năng và INV mà AC nhắc tới; tính năng khác và INV khác chỉ báo', () => {
    tests('AC-90-01');
    const red = run('--feature', 'F90');
    expect(red.status).toBe(1);
    expect(red.out).toContain('feature F90 chưa có test: 2 ID (AC-90-02, INV-01)');
    expect(red.out).toContain('Ngoài feature F90, chưa có test: 2 ID');
    tests('AC-90-01', 'AC-90-02', 'INV-01');
    expect(run('--feature', 'F90')).toMatchObject({ status: 0, out: expect.stringContaining('strict theo feature F90') });
    expect(run('--feature', 'F90,F91')).toMatchObject({ status: 1, out: expect.stringContaining('1 ID (AC-91-01)') });
  });

  it('--later: tiêu chí chưa tới lượt chỉ báo; mã đã có test hoặc không có trong spec thì nhắc bỏ', () => {
    tests('AC-90-02');
    expect(run('--feature', 'F90')).toMatchObject({ status: 1 });
    const out = run('--feature', 'F90', '--later', 'AC-90-01,AC-90-02,AC-90-09');
    expect(out.status).toBe(0);
    expect(out.out).toContain('AC-90-02 đã có test');
    expect(out.out).toContain('AC-90-09 không có trong spec');
    expect(out.out).toContain('Ngoài feature F90, chưa có test: 4 ID');
    for (const args of [['--phase', '3', '--later', 'AC-90-01'], ['--feature', 'F90', '--later', 'x'], ['--feature', 'F90', '--later']]) {
      expect(run(...args)).toMatchObject({ status: 1, out: expect.stringContaining('--later chỉ đi cùng --feature') });
    }
  });

  it('tính năng không có spec, hoặc spec không đọc được AC → đỏ', () => {
    write('docs/v2/features/F92-c/spec.md', 'Trạng thái: approved   Phase: 3\n');
    expect(run('--feature', 'F99')).toMatchObject({ status: 1, out: expect.stringContaining('không có spec của F99') });
    expect(run('--feature', 'F92')).toMatchObject({ status: 1, out: expect.stringContaining('F92: không đọc được AC nào') });
  });

  it.each([[['--feature']], [['--feature', 'f90']], [['--feature', 'F90,']], [['--feature', 'F90', '--phase', '3']], [['--feature', 'F90', '--strict']]])('%j → đỏ, không chạy nhầm sang cổng khác', (args) => {
    expect(run(...args)).toMatchObject({ status: 1, out: expect.stringContaining('--feature cần mã dạng') });
  });
});

describe('danh sách thử tay', () => {
  beforeEach(() => tests('AC-90-01', 'INV-01'));

  it('dòng đủ mục và có biên bản → tính là đã kiểm; chưa có dòng → đỏ', () => {
    manual();
    expect(run('--feature', 'F90')).toMatchObject({ status: 1, out: expect.stringContaining('1 ID (AC-90-02)') });
    manual(GOOD);
    expect(run('--feature', 'F90')).toMatchObject({ status: 0, out: expect.stringContaining('Thử tay: 1 ID (AC-90-02)') });
  });

  it.each([
    ['thiếu biên bản', '| AC-90-02 |  | 2026-12-30 | 0.9.0 |', 'biên bản phải là link'],
    ['thiếu ngày', `| AC-90-02 | ${RECORD} |  | 0.9.0 |`, 'ngày thử'],
    ['ngày không có thật', `| AC-90-02 | ${RECORD} | 2026-02-30 | 0.9.0 |`, 'ngày thử'],
    ['thiếu phiên bản', `| AC-90-02 | ${RECORD} | 2026-12-30 |  |`, 'phiên bản đã thử'],
    ['thiếu cột', `| AC-90-02 | ${RECORD} | 2026-12-30 |`, 'cần 4 mục, thấy 3'],
    ['không có file biên bản', '| AC-90-02 | [x](../plans/khac.md) | 2026-12-30 | 0.9.0 |', 'không có file biên bản'],
    ['biên bản là thư mục', '| AC-90-02 | [x](../plans) | 2026-12-30 | 0.9.0 |', 'không có file biên bản'],
    ['biên bản ngoài repo', '| AC-90-02 | [x](../../../x.md) | 2026-12-30 | 0.9.0 |', 'nằm ngoài repo'],
    ['biên bản trên web', '| AC-90-02 | [x](https://example.test/x.md) | 2026-12-30 | 0.9.0 |', 'link tương đối'],
    ['tiêu chí không có', `| AC-90-09 | ${RECORD} | 2026-12-30 | 0.9.0 |`, 'không phải AC có trong spec'],
    ['ghi hai lần', `${GOOD}\n${GOOD}`, 'ghi hai lần'],
  ])('%s → đỏ ở mọi cổng, kể cả khi chỉ báo', (_, row, message) => {
    manual(row);
    for (const args of [['--feature', 'F90'], []]) expect(run(...args)).toMatchObject({ status: 1, out: expect.stringContaining(message) });
  });

  it('bảng sai cột → đỏ', () => {
    write('docs/v2/manual-tests.md', '| AC | Ngày |\n|---|---|\n');
    expect(run()).toMatchObject({ status: 1, out: expect.stringContaining('cần đúng một bảng có các cột') });
  });
});
