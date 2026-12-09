import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check, flatten, usedKeys } from '../i18n-check.ts';
import { countLines, isTestFile } from '../lib/files.ts';
import { scanText } from '../secret-scan.ts';
import { KERNEL_LOC_BUDGET, measure } from '../size-check.ts';
import { loadSpec, parseFeatureSpec, parseInvs, testIds, trace } from '../trace-check.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-gates-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), text);
};

describe('i18n-check', () => {
  it('phát hiện khoá thiếu, rỗng và khoá dùng nhưng không khai báo', () => {
    const vi = flatten({ app: { name: 'aidev', stop: 'Dừng' }, x_one: 'một' });
    const ja = flatten({ app: { name: 'aidev', stop: '' }, x_one: 'ひとつ', extra: 'e' });
    const used = new Map([['app.name', 'a.tsx'], ['x', 'b.tsx'], ['missing', 'c.tsx']]);
    const errs = check({ vi, ja }, used);
    expect(errs).toContain('Thiếu khoá "extra" trong vi.json');
    expect(errs).toContain('Khoá "app.stop" rỗng trong ja.json');
    expect(errs).toContain('Khoá "missing" dùng ở c.tsx nhưng không có trong tệp ngôn ngữ');
    expect(errs).toHaveLength(3);
  });

  it('tìm khoá trong mã nguồn', () => {
    expect(usedKeys(`t('a.b'); t("c"); <Trans i18nKey="d" />; format('x')`)).toEqual(['a.b', 'c', 'd']);
  });
});

describe('secret-scan', () => {
  it('bắt các dạng secret phổ biến và cho phép dòng đánh dấu', () => {
    const fake = ['sk', 'ant', 'api03', 'A'.repeat(30)].join('-');
    expect(scanText(`const k = "${fake}"`)).toHaveLength(1);
    expect(scanText(`-----BEGIN ${'RSA '}PRIVATE KEY-----`)).toHaveLength(1);
    expect(scanText(`x = "${fake}" // secret-scan:allow fixture`)).toHaveLength(0);
    expect(scanText('const TYPESAFE_API_KEY = process.env.TYPESAFE_API_KEY')).toHaveLength(0);
  });
});

describe('size-check', () => {
  it('đếm LOC kernel (không tính test), ADR và file lớn nhất', () => {
    write('packages/kernel/src/a.ts', 'a\nb\nc\n');
    write('packages/kernel/test/a.test.ts', 'x\n'.repeat(50));
    write('packages/steps/src/b.ts', 'x\n'.repeat(10));
    write('docs/adr/ADR-001-x.md', '#');
    const r = measure(tmp);
    expect(r.kernelLoc).toBe(3);
    expect(r.largestFile).toEqual({ file: 'packages/steps/src/b.ts', lines: 10 });
    expect(r.adrCount).toBe(1);
    expect(r.errors).toEqual([]);
    expect(KERNEL_LOC_BUDGET).toBe(4000);
  });

  it('tiện ích đếm dòng và nhận diện test', () => {
    expect(countLines('')).toBe(0);
    expect(countLines('a\nb')).toBe(2);
    expect(isTestFile('packages/x/test/a.ts')).toBe(true);
    expect(isTestFile('packages/x/src/a.test.ts')).toBe(true);
    expect(isTestFile('packages/x/src/a.ts')).toBe(false);
  });
});

describe('trace-check', () => {
  const spec = [
    '# F01', 'Trạng thái: approved (Owner duyệt 2026-12-09)   Phase: 1', '## 7',
    '- AC-01-01: Given a', '- AC-01-02: Given b',
  ].join('\n');

  it('đọc trạng thái + AC của feature và INV của 02 §15', () => {
    expect(parseFeatureSpec(spec)).toEqual({ status: 'approved', acs: ['AC-01-01', 'AC-01-02'] });
    expect(parseInvs('| ID | x |\n|---|---|\n| INV-01 | a |\n| INV-02 | b |')).toEqual(['INV-01', 'INV-02']);
  });

  it('lấy ID từ tên test', () => {
    expect(testIds(`it('AC-01-01: x', () => {}); describe("INV-02 và AC-01-02", () => {}); it.each([1])('y')`)).toEqual([
      'AC-01-01', 'INV-02', 'AC-01-02',
    ]);
  });

  it('báo AC/INV thiếu test và ID treo', () => {
    write('spec/features/F01-a/spec.md', spec);
    write('spec/features/F05-b/spec.md', '# F05\nTrạng thái: draft\n- AC-05-01: x\n');
    write('spec/02-framework-spec.md', '| INV-01 | a |\n| INV-02 | b |\n');
    const ids = loadSpec(path.join(tmp, 'spec'));
    expect([...ids.approvedAcs]).toEqual(['AC-01-01', 'AC-01-02']);
    const r = trace(ids, new Map([['a.test.ts', ['AC-01-01', 'INV-01', 'AC-05-01', 'AC-09-09']]]));
    expect(r.missingAc).toEqual(['AC-01-02']);
    expect(r.missingInv).toEqual(['INV-02']);
    expect(r.dangling).toEqual([{ id: 'AC-09-09', file: 'a.test.ts' }]);
  });
});
