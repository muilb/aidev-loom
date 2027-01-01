/// <reference lib="dom" />
// T-16-73 trên bản đóng gói E2E (F16 R32): dữ liệu cấu trúc 16 mở bằng app này → có bản chép rồi mới nâng; quay lại bằng bản chép
// theo `docs/huong-dan-quay-lai-ban-cu.md` rồi nâng lại được; không chép được thì app vẫn mở và báo một lần.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, tmp } from './packaged.ts';

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Chạy một đoạn mã với gói store ở tiến trình Node riêng: app desktop không phụ thuộc gói đó, mà bản đóng gói chỉ biết cấu trúc mới nhất. */
const STORE = path.join(import.meta.dirname, '..', '..', '..', 'packages', 'adapters', 'store');
function store<T>(code: string, ...args: string[]): T {
  const script = `import { LATEST_SCHEMA_VERSION, MIGRATIONS, openDb, openStore, schemaVersion } from './src/index.ts';
    const [file, ...rest] = process.argv.slice(1);
    console.log(JSON.stringify((() => { ${code} })() ?? null));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module-typescript', '-e', script, '--', ...args], { cwd: STORE, encoding: 'utf8' })) as T;
}
/** Thư mục dữ liệu như app bản trước để lại: cấu trúc 16, một project. */
function oldHome(name: string): { home: string; file: string } {
  const home = tmp(name);
  const file = path.join(home, 'aidev.db');
  store(`const db = openStore(file, MIGRATIONS.slice(0, 16));
    db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('01J0000000000000000000000P', 'Dữ liệu cũ', ?, 1)").run(rest[0]);
    db.close();`, file, path.join(home, 'x'));
  return { home, file };
}
const isLatest = (file: string): boolean => store('const db = openDb(file); const v = schemaVersion(db); db.close(); return v === LATEST_SCHEMA_VERSION;', file);
const copies = (home: string): string[] => fs.readdirSync(path.join(home, 'backup'));
const names = async (win: Parameters<typeof call>[0]): Promise<string[]> =>
  (await call<{ items: { project: { name: string } }[] }>(win, 'projects.list', {})).items.map((p) => p.project.name);

test('AC-16-30: nâng từ cấu trúc 16, quay lại bằng bản chép rồi nâng lại → dữ liệu còn đủ', async () => {
  const { home, file } = oldHome('aidev e2e nang du lieu ');
  const first = await launch({ AIDEV_HOME: home });
  try {
    expect(await names(first.win)).toEqual(['Dữ liệu cũ']);
  } finally {
    await first.app.close();
  }
  expect([isLatest(file), copies(home)]).toEqual([true, [expect.stringMatching(/^aidev-v16-.*Z\.db$/)]]);

  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
  fs.copyFileSync(path.join(home, 'backup', copies(home)[0] as string), file);
  expect(store(`const db = openStore(file, MIGRATIONS.slice(0, 16)); const out = [schemaVersion(db), db.prepare('SELECT name FROM projects').all()]; db.close(); return out;`, file))
    .toEqual([16, [{ name: 'Dữ liệu cũ' }]]);

  const again = await launch({ AIDEV_HOME: home });
  try {
    expect(await names(again.win)).toEqual(['Dữ liệu cũ']);
    await expect(again.win.getByRole('region', { name: /Bản sao dữ liệu cũ|以前のデータのコピー/ })).toHaveCount(0);
  } finally {
    await again.app.close();
  }
  expect(isLatest(file)).toBe(true);
});

test('AC-16-31: không chép được → app vẫn mở và báo; đóng dòng báo rồi tải lại cửa sổ → không hiện lại', async () => {
  const { home, file } = oldHome('aidev e2e khong chep duoc ');
  fs.writeFileSync(path.join(home, 'backup'), 'không phải thư mục');
  const { app, win } = await launch({ AIDEV_HOME: home });
  const banner = win.getByRole('region', { name: /Bản sao dữ liệu cũ|以前のデータのコピー/ });
  try {
    await expect(banner).toBeVisible();
    expect(await names(win)).toEqual(['Dữ liệu cũ']);
    await banner.getByRole('button').click();
    await expect(banner).toHaveCount(0);
    await win.reload();
    await expect.poll(() => names(win)).toEqual(['Dữ liệu cũ']);
    await expect(win.locator('main')).toBeVisible();
    await expect(banner).toHaveCount(0);
  } finally {
    await app.close();
  }
  expect(isLatest(file)).toBe(true);
});
