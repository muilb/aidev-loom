import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { countLines, isTestFile } from '../lib/files.ts';
import { scanText } from '../secret-scan.ts';
import { MANIFEST, OPENING_ENTRIES } from '../lib/opening-size.ts';
import { PACKAGE_LOC_BUDGETS, RENDERER_BUNDLE_BUDGET, hasRendererBuild, measure } from '../size-check.ts';
import { loadSpec, parseFeatureSpec, parseInvs, trace } from '../trace-check.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-gates-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), text);
};

// i18n-check theo namespace: scripts/test/i18n-check.test.ts (T-12-11).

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
  const locOf = (r: ReturnType<typeof measure>, pkg: string): number | null | undefined =>
    r.packages.find((p) => p.pkg === pkg)?.loc;

  it('đếm LOC từng package (không tính test), ADR và file lớn nhất', () => {
    write('packages/kernel/src/a.ts', 'a\nb\nc\n');
    write('packages/kernel/test/a.test.ts', 'x\n'.repeat(50));
    write('packages/services/settings/src/s.ts', 'x\n'.repeat(4));
    write('packages/services/settings/test/s.test.ts', 'x\n'.repeat(40));
    write('packages/steps/src/b.ts', 'x\n'.repeat(10));
    write('docs/adr/ADR-001-x.md', '#');
    const r = measure(tmp);
    expect(locOf(r, 'packages/kernel')).toBe(3);
    expect(locOf(r, 'packages/services/settings')).toBe(4);
    expect(locOf(r, 'packages/services/memory')).toBeNull(); // chưa có thư mục
    expect(r.largestFile).toEqual({ file: 'packages/steps/src/b.ts', lines: 10 });
    expect(r.adrCount).toBe(1);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('bảng trần theo ADR-014 §4, lõi theo ADR-017, bundle renderer theo ADR-028, memory theo ADR-016, ADR-018, trạm theo ADR-025', () => {
    expect(PACKAGE_LOC_BUDGETS).toEqual({
      'packages/kernel': 9000,
      'packages/services/project': 1600,
      'packages/services/project-cleanup': 300,
      'packages/services/project-checks': 800,
      'packages/services/checks-detect': 400,
      'packages/services/views': 1000,
      'packages/services/session-views': 800,
      'packages/services/agents': 1000,
      'packages/services/workflow-catalog': 1000,
      'packages/services/diagnostics': 600,
      'packages/services/settings': 500,
      'packages/services/memory': 3000,
      'packages/services/memory-retrieval': 2400,
      'packages/services/decisions': 900,
      'packages/services/audit': 1000,
      'packages/services/review': 400,
      'packages/services/findings': 800,
      'packages/services/workflow-library': 1000,
      'packages/services/workflow-dry-run': 300,
      'packages/services/workflow-kit': 300,
      'packages/services/config': 1200,
      'packages/services/config-trust': 600,
      'packages/services/board': 1600,
      'packages/services/station-link': 1000,
      'packages/services/board-take': 500,
      'packages/services/board-claims': 600,
      'packages/services/board-plan': 500,
      'packages/services/board-drafts': 400,
      'packages/services/pr-feedback': 600,
      'packages/services/pr-fix': 400,
      'packages/services/attachments': 700,
      'packages/station-board': 1200,
      'apps/station': 1600,
    });
    expect(RENDERER_BUNDLE_BUDGET).toBe(2_359_296);
  });

  it('vượt trần một package là lỗi, thông báo trỏ tới ADR-014', () => {
    const r0 = path.join(tmp, 'over-cap');
    write('over-cap/packages/services/settings/src/a.ts', 'x\n'.repeat(501));
    write('over-cap/packages/kernel/src/a.ts', 'x\n'.repeat(9000));
    const r = measure(r0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('packages/services/settings 501 > 500');
    expect(r.errors[0]).toContain('ADR-014');
    write('over-cap/packages/kernel/src/b.ts', 'x\n');
    expect(measure(r0).errors.some((e) => e.includes('packages/kernel 9001 > 9000') && e.includes('ADR-014'))).toBe(true);
  });

  it('thư mục dưới packages/services/ không có trong bảng là lỗi', () => {
    const r0 = path.join(tmp, 'unknown-service');
    write('unknown-service/packages/services/billing/package.json', '{}');
    const r = measure(r0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('packages/services/billing');
    expect(r.errors[0]).toContain('ADR-013');
  });

  it('đạt 90 % trần thì cảnh báo, không fail', () => {
    const r0 = path.join(tmp, 'warn-cap');
    write('warn-cap/packages/services/agents/src/a.ts', 'x\n'.repeat(899));
    expect(measure(r0).warnings).toEqual([]);
    write('warn-cap/packages/services/agents/src/b.ts', 'x\n'); // 900 = 90 % của 1 000
    const r = measure(r0);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('packages/services/agents 900 / 1000');
  });

  it('bundle renderer: đếm JS + CSS trong apps/ui/dist, vượt 2,25 MiB là lỗi (01 §3.2)', () => {
    const r0 = path.join(tmp, 'ui-budget');
    expect(measure(r0).rendererBundleBytes).toBeNull();
    expect(hasRendererBuild(r0)).toBe(false);
    write('ui-budget/apps/ui/vite.config.ts', 'export default {}');
    write('ui-budget/apps/ui/dist/index.html', 'x'.repeat(2_000_000));
    write('ui-budget/apps/ui/dist/assets/logo.png', 'x'.repeat(2_000_000));
    write('ui-budget/apps/ui/dist/assets/index.js', 'x'.repeat(600_000));
    write('ui-budget/apps/ui/dist/assets/index.css', 'x'.repeat(400_000));
    expect(hasRendererBuild(r0)).toBe(true);
    const ok = measure(r0);
    expect(ok.rendererBundleBytes).toBe(1_000_000);
    expect(ok.errors).toEqual([]);
    write('ui-budget/apps/ui/dist/assets/screen.js', 'x'.repeat(RENDERER_BUNDLE_BUDGET - 1_000_000 + 1));
    expect(measure(r0).errors).toEqual([`Bundle renderer ${RENDERER_BUNDLE_BUDGET + 1} B > ${RENDERER_BUNDLE_BUDGET} B`]);
  });

  it('T-05-64: phần nạp lúc mở app = khung + màn đầu + một ngôn ngữ, tệp dùng chung tính một lần', () => {
    const dist = 'ui-opening/apps/ui/dist';
    const [shell, sessions, body] = OPENING_ENTRIES as [string, string, string];
    const manifest = {
      [shell]: { file: 'assets/index.js', css: ['assets/index.css'], imports: ['_shared.js'] },
      [sessions]: { file: 'assets/sessions.js', imports: ['_shared.js', shell] },
      [body]: { file: 'assets/body.js', css: ['assets/body.css'], imports: ['_shared.js'] },
      '_shared.js': { file: 'assets/shared.js' },
      'src/screens/board/index.tsx': { file: 'assets/board.js' },
      'aidev-strings-vi': { file: 'assets/vi.js' },
      'aidev-strings-ja': { file: 'assets/ja.js' },
    };
    const sizes = { 'index.js': 1, 'index.css': 2, 'sessions.js': 4, 'body.js': 8, 'body.css': 16, 'shared.js': 32, 'board.js': 64, 'vi.js': 128, 'ja.js': 256 };
    for (const [name, n] of Object.entries(sizes)) write(`${dist}/assets/${name}`, 'x'.repeat(n));
    const r0 = path.join(tmp, 'ui-opening');
    expect(measure(r0).rendererOpeningBytes).toBeNull();
    write(`${dist}/${MANIFEST}`, JSON.stringify(manifest));
    expect(measure(r0)).toMatchObject({ rendererBundleBytes: 511, rendererOpeningBytes: 1 + 2 + 4 + 8 + 16 + 32 + 256, errors: [] });
    // Đổi tên màn đầu mà quên sửa danh sách → lỗi, không in một số nhỏ hơn thật.
    const { [body]: _gone, ...rest } = manifest;
    write(`${dist}/${MANIFEST}`, JSON.stringify(rest));
    expect(() => measure(r0)).toThrow(/SessionsBody/);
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

  it('nhận AC có chú thích trong ngoặc trước dấu hai chấm', () => {
    const withNote = ['Trạng thái: approved', '- AC-06-13 (INV-13): Given a', '- AC-01-09 (NFR-02): Given b', '- AC-01-10 (x) y: không phải định nghĩa'].join('\n');
    expect(parseFeatureSpec(withNote).acs).toEqual(['AC-06-13', 'AC-01-09']);
  });

  it('báo AC/INV thiếu test và ID treo', () => {
    write('spec/features/F01-a/spec.md', spec);
    write('spec/features/F05-b/spec.md', '# F05\nTrạng thái: draft\n- AC-05-01: x\n');
    write('spec/02-framework-spec.md', '| INV-01 | a |\n| INV-02 | b |\n');
    const ids = loadSpec(path.join(tmp, 'spec'));
    expect([...ids.approvedAcs]).toEqual(['AC-01-01', 'AC-01-02']);
    const r = trace(ids, new Map([['a.test.ts', ['AC-01-01', 'INV-01', 'AC-05-01', 'AC-09-09'].map((id) => ({ id, state: 'on' as const }))]]));
    expect(r.missingAc).toEqual(['AC-01-02']);
    expect(r.missingInv).toEqual(['INV-02']);
    expect(r.dangling).toEqual([{ id: 'AC-09-09', file: 'a.test.ts' }]);
  });
});
