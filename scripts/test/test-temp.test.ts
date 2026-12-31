// T-16-64: mỗi lượt test dùng một thư mục tạm riêng, xong lượt thì mất hết.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deadTestTemps, TEST_TEMP_MARK, TEST_TEMP_PREFIX } from '../test-temp.ts';

const FILE = pathToFileURL(fileURLToPath(new URL('../test-temp.ts', import.meta.url))).href;
let base = '';
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'tạm '));
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

/** Chạy một lượt ở tiến trình riêng có thư mục tạm là `base`. */
function run(code: string): { pid: number; out: string } {
  const text = `import setup from ${JSON.stringify(FILE)}; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';\n${code}`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', text], { env: { ...process.env, TEMP: base, TMP: base, TMPDIR: base }, encoding: 'utf8' });
  expect(r.stderr.replace(/.*Warning.*\n?|.*--trace-warnings.*\n?/g, '')).toBe('');
  return { pid: r.pid, out: r.stdout.trim() };
}

describe('test-temp', () => {
  it('lượt test đang chạy: thư mục tạm của test và của tiến trình con đều nằm trong thư mục của lượt', () => {
    expect(path.basename(os.tmpdir())).toMatch(new RegExp(`^${TEST_TEMP_PREFIX}\\d+$`));
    expect(spawnSync(process.execPath, ['-p', 'os.tmpdir()'], { encoding: 'utf8' }).stdout.trim()).toBe(os.tmpdir());
  });

  it('test quên dọn: xong lượt thì mất hết, biến môi trường trở lại như cũ; project thứ hai dùng chung, không dọn sớm', () => {
    const { out } = run(`
      const done = setup(); const mine = os.tmpdir();
      fs.mkdirSync(path.join(mine, 'quên', 'sâu'), { recursive: true }); fs.writeFileSync(path.join(mine, 'quên', 'a'), 'x');
      const second = setup();
      const during = fs.readdirSync(${JSON.stringify(base)}).length;
      done();
      console.log(JSON.stringify([mine !== os.tmpdir(), second === undefined, during, os.tmpdir() === ${JSON.stringify(base)}, fs.readdirSync(${JSON.stringify(base)})]));`);
    expect(JSON.parse(out)).toEqual([true, true, 1, true, []]);
  });

  it('lượt trước bị tắt ngang: lượt sau dọn hộ; không đụng lượt đang chạy và thư mục khác', () => {
    const { pid } = run('setup(); process.exit(0);');
    expect(fs.readdirSync(base)).toEqual([`${TEST_TEMP_PREFIX}${pid}`]);
    const kept = [`${TEST_TEMP_PREFIX}${process.pid}`, 'aidev home cũ', `${TEST_TEMP_PREFIX}khac`];
    for (const d of kept) fs.mkdirSync(path.join(base, d));
    fs.writeFileSync(path.join(base, kept[0] ?? '', TEST_TEMP_MARK), '');
    expect(deadTestTemps(base)).toHaveLength(1);
    run('setup()();');
    expect(fs.readdirSync(base).sort()).toEqual([...kept].sort());
  });

  it('trùng tên mà không có file đánh dấu → của chương trình khác, giữ nguyên kể cả khi trùng số tiến trình', () => {
    const dead = path.join(base, `${TEST_TEMP_PREFIX}${spawnSync(process.execPath, ['-e', '']).pid}`);
    fs.mkdirSync(dead);
    fs.writeFileSync(path.join(dead, 'dữ liệu'), 'x');
    expect(deadTestTemps(base)).toEqual([]);
    const { out } = run(`
      const same = path.join(os.tmpdir(), '${TEST_TEMP_PREFIX}' + process.pid);
      fs.mkdirSync(same); fs.writeFileSync(path.join(same, 'a'), 'x');
      let refused = false; try { setup(); } catch { refused = true; }
      const kept = fs.readdirSync(same);
      fs.writeFileSync(path.join(same, '${TEST_TEMP_MARK}'), '');
      const done = setup(); const fresh = fs.readdirSync(same); done();
      console.log(JSON.stringify([refused, kept, fresh, fs.existsSync(same)]));`);
    expect(JSON.parse(out)).toEqual([true, ['a'], [TEST_TEMP_MARK], false]);
    expect(fs.readdirSync(dead)).toEqual(['dữ liệu']);
  });
});
