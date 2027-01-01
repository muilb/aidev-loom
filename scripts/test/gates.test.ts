import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { countLines, isTestFile } from '../lib/files.ts';
import { scanText } from '../secret-scan.ts';
import { DEFERRED, MANIFEST, SCREENS, WITH_SCREEN } from '../lib/opening-size.ts';
import { PACKAGE_LOC_BUDGETS, RENDERER_CODE_BUDGET, RENDERER_OPENING_BUDGET, RENDERER_TEXT_BUDGETS, hasRendererBuild, measure, unmeasured } from '../size-check.ts';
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

  it('bảng trần theo ADR-014 §4, lõi theo ADR-038, bundle renderer theo ADR-028, memory theo ADR-016, ADR-018, trạm theo ADR-025', () => {
    expect(PACKAGE_LOC_BUDGETS).toEqual({
      'packages/kernel': 8000,
      'packages/guard': 1200,
      'packages/event-log': 800,
      'packages/services/project': 1600,
      'packages/services/project-cleanup': 300,
      'packages/services/workspace-precheck': 300,
      'packages/services/project-checks': 800,
      'packages/services/checks-detect': 400,
      'packages/services/views': 1000,
      'packages/services/session-views': 800,
      'packages/services/session-rounds': 400,
      'packages/services/agents': 1000,
      'packages/services/workflow-catalog': 1000,
      'packages/services/diagnostics': 600,
      'packages/services/settings': 500,
      'packages/services/memory': 3000,
      'packages/services/memory-retrieval': 2400,
      'packages/services/decisions': 900,
      'packages/services/workflow-suggest': 300,
      'packages/services/audit': 1000,
      'packages/services/data-cleanup': 700,
      'packages/services/review': 400,
      'packages/services/findings': 800,
      'packages/services/workflow-library': 1000,
      'packages/services/workflow-dry-run': 300,
      'packages/services/workflow-kit': 300,
      'packages/services/repo-outline': 400,
      'packages/services/memory-notes': 1400,
      'packages/services/memory-assist': 400,
      'packages/services/memory-lessons': 620,
      'packages/services/config': 1200,
      'packages/services/config-trust': 600,
      'packages/services/board': 1600,
      'packages/services/station-link': 1000,
      'packages/services/board-take': 500,
      'packages/services/board-claims': 600,
      'packages/services/board-notes': 400,
      'packages/services/board-plan': 500,
      'packages/services/board-drafts': 400,
      'packages/services/pr-feedback': 600,
      'packages/services/pr-fix': 400,
      'packages/services/pr-review': 600,
      'packages/services/attachments': 700,
      'packages/station-board': 1200,
      'apps/station': 1600,
    });
    expect(RENDERER_CODE_BUDGET).toBe(2_228_224);
    expect(RENDERER_TEXT_BUDGETS).toEqual({ vi: 188_416, ja: 245_760 });
    expect(RENDERER_OPENING_BUDGET).toBe(1_572_864);
  });

  it('vượt trần một package là lỗi, thông báo trỏ tới ADR-014', () => {
    const r0 = path.join(tmp, 'over-cap');
    write('over-cap/packages/services/settings/src/a.ts', 'x\n'.repeat(501));
    write('over-cap/packages/kernel/src/a.ts', 'x\n'.repeat(8000));
    const r = measure(r0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('packages/services/settings 501 > 500');
    expect(r.errors[0]).toContain('ADR-014');
    write('over-cap/packages/kernel/src/b.ts', 'x\n');
    expect(measure(r0).errors.some((e) => e.includes('packages/kernel 8001 > 8000') && e.includes('ADR-014'))).toBe(true);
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

  it('bundle renderer: đếm JS + CSS trong apps/ui/dist, vượt trần code là lỗi; bản build không có manifest thì mọi byte là code (01 §3.2)', () => {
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
    write('ui-budget/apps/ui/dist/assets/screen.js', 'x'.repeat(RENDERER_CODE_BUDGET - 1_000_000 + 1));
    expect(measure(r0).errors).toEqual([expect.stringContaining(`Code giao diện ${RENDERER_CODE_BUDGET + 1} B > ${RENDERER_CODE_BUDGET} B`)]);
  });

  describe('T-05-64: phần nạp lúc mở app', () => {
    const [SESSIONS, WORKFLOWS] = ['src/screens/sessions/index.tsx', 'src/screens/workflows/index.tsx'];
    const [BODY, EDITOR] = WITH_SCREEN as [string, string];
    const [DRAFT] = DEFERRED as [string];
    /** Mỗi tệp một luỹ thừa của 2 nên tổng cho biết đúng tệp nào được tính. */
    const SIZES = { shell: 1, 'shell.css': 2, sessions: 4, body: 8, 'body.css': 16, shared: 32, draft: 64, vi: 128, ja: 256, workflows: 512, editor: 1024, other: 2048 };
    const js = (name: string) => `assets/${name}.js`;
    const later = (name: string, more: object = {}) => ({ file: js(name), isDynamicEntry: true, ...more });
    const base = {
      ...Object.fromEntries([...SCREENS, ...DEFERRED].map((s) => [s, later('empty')])),
      'index.html': { file: js('shell'), css: ['assets/shell.css'], imports: ['_shared.js'], dynamicImports: [...SCREENS, 'aidev-strings-vi', 'aidev-strings-ja'] },
      [SESSIONS]: later('sessions', { imports: ['_shared.js', 'index.html'], dynamicImports: [BODY] }),
      [BODY]: later('body', { css: ['assets/body.css'], imports: ['_shared.js'], dynamicImports: [DRAFT] }),
      [WORKFLOWS]: later('workflows'),
      [EDITOR]: later('editor'),
      [DRAFT]: later('draft'),
      '_shared.js': { file: js('shared') },
      'aidev-strings-vi': later('vi'),
      'aidev-strings-ja': later('ja'),
    };
    const run = (name: string, manifest: object | null) => {
      const dist = `${name}/apps/ui/dist`;
      write(`${dist}/assets/empty.js`, '');
      for (const [file, n] of Object.entries(SIZES)) write(`${dist}/assets/${file.includes('.') ? file : `${file}.js`}`, 'x'.repeat(n));
      if (manifest) write(`${dist}/${MANIFEST}`, JSON.stringify(manifest));
      return measure(path.join(tmp, name));
    };
    const SHELL_AND_JA = 1 + 2 + 32 + 256;

    it('khung + màn + ngôn ngữ nặng nhất; tệp dùng chung tính một lần, phần được phép nạp sau không tính', () => {
      expect(run('open-none', null).rendererOpening).toBeNull();
      expect(run('open-sessions', { ...base, [WORKFLOWS]: later('empty') })).toMatchObject({ rendererOpening: { screen: SESSIONS, bytes: SHELL_AND_JA + 4 + 8 + 16 }, errors: [] });
    });

    it('lấy màn nặng nhất; màn Workflows tính cả ô soạn', () => {
      expect(run('open-workflows', { ...base, [WORKFLOWS]: later('workflows', { dynamicImports: [EDITOR] }) }).rendererOpening).toEqual({ screen: WORKFLOWS, bytes: SHELL_AND_JA + 512 + 1024 });
    });

    it('vượt trần nạp lúc mở app là lỗi nêu tên màn, dù tổng còn trong trần; vừa đúng trần thì đạt', () => {
      const own = SIZES.workflows + SIZES.editor;
      const root = path.join(tmp, 'open-over');
      run('open-over', { ...base, [WORKFLOWS]: later('workflows', { dynamicImports: [EDITOR] }) });
      const shell = (bytes: number) => (write('open-over/apps/ui/dist/assets/shell.js', 'x'.repeat(bytes)), measure(root).errors);
      const room = RENDERER_OPENING_BUDGET - (SHELL_AND_JA - SIZES.shell) - own;
      expect(shell(room)).toEqual([]);
      expect(shell(room + 1)).toEqual([expect.stringContaining(`Nạp lúc mở app ${RENDERER_OPENING_BUDGET + 1} B > ${RENDERER_OPENING_BUDGET} B (nặng nhất: ${WORKFLOWS}`)]);
    });

    it('T-16-78: code và chữ của từng ngôn ngữ có trần riêng; vừa đúng trần thì đạt, vượt một byte thì lỗi nêu đúng phần đó', () => {
      const root = path.join(tmp, 'split-caps');
      const first = run('split-caps', base);
      expect([first.rendererTextBytes, first.errors]).toEqual([{ vi: SIZES.vi, ja: SIZES.ja }, []]);
      const fill = (name: string, bytes: number) => (write(`split-caps/apps/ui/dist/assets/${name}.js`, 'x'.repeat(bytes)), measure(root).errors);
      const [vi, ja] = [RENDERER_TEXT_BUDGETS['vi'] ?? 0, RENDERER_TEXT_BUDGETS['ja'] ?? 0];
      // `other` không thuộc phần nạp lúc mở app, nên trần kia không đỏ theo.
      const code = (first.rendererBundleBytes ?? 0) - SIZES.vi - SIZES.ja - SIZES.other;
      expect([fill('vi', vi), fill('ja', ja), fill('other', RENDERER_CODE_BUDGET - code)]).toEqual([[], [], []]);
      expect(fill('other', RENDERER_CODE_BUDGET - code + 1)).toEqual([expect.stringContaining(`Code giao diện ${RENDERER_CODE_BUDGET + 1} B > ${RENDERER_CODE_BUDGET} B`)]);
      // Bớt code không bù được cho chữ, và ngôn ngữ này không bù cho ngôn ngữ kia.
      fill('other', 0);
      expect(fill('ja', ja + 1)).toEqual([expect.stringContaining(`Chữ dịch "ja" ${ja + 1} B > ${ja} B`)]);
      fill('ja', 0);
      expect(fill('vi', vi + 1)).toEqual([expect.stringContaining(`Chữ dịch "vi" ${vi + 1} B > ${vi} B`)]);
    });

    it('T-16-78: ngôn ngữ mới chưa khai trần → lỗi nêu tên; khai trần mà bản build không có → lỗi', () => {
      // `constructor`: tên có sẵn ở mọi object, không được coi là đã khai.
      for (const lang of ['en', 'constructor']) {
        expect(run(`lang-${lang}`, { ...base, [`aidev-strings-${lang}`]: later('draft') }).errors, lang).toEqual([expect.stringContaining(`Chữ dịch "${lang}" (${SIZES.draft} B) chưa có trần trong RENDERER_TEXT_BUDGETS`)]);
      }
      const { 'aidev-strings-vi': _vi, ...noVi } = base;
      expect(run('lang-gone', noVi).errors).toEqual([expect.stringContaining('RENDERER_TEXT_BUDGETS có "vi" nhưng bản build không có')]);
    });

    it('có bản build mà thiếu manifest → lỗi, không bỏ qua trần lúc mở app; chưa build thì không bắt', () => {
      expect(unmeasured(run('open-no-manifest', null), false)).toEqual([expect.stringContaining(`thiếu ${MANIFEST}`)]);
      expect(unmeasured(run('open-manifest', base), true)).toEqual([]);
      const none = { rendererBundleBytes: null, rendererOpening: null, openingFailed: false };
      expect([unmeasured(none, false), unmeasured(none, true)]).toEqual([[], ['vite build xong nhưng không thấy apps/ui/dist']]);
    });

    it('phần tải sau chưa có trong danh sách → lỗi nêu tên, không in số nhỏ hơn thật', () => {
      const r = run('open-unknown', { ...base, 'src/screens/sessions/ConversationTab.tsx': later('other') });
      expect(r.rendererOpening).toBeNull();
      expect(r.errors).toEqual([expect.stringContaining('"src/screens/sessions/ConversationTab.tsx" tải sau nhưng chưa có trong danh sách nào')]);
      expect(unmeasured(r, true)).toEqual([]);
    });

    it('danh sách có tên không còn trong bản build, hoặc không tách chữ theo ngôn ngữ → lỗi', () => {
      const { [BODY]: _body, 'aidev-strings-vi': _vi, 'aidev-strings-ja': _ja, ...rest } = base;
      const [error] = run('open-stale', rest).errors;
      expect(error).toContain(`không còn "${BODY}"`);
      expect(error).toContain('không có tệp chữ theo ngôn ngữ');
    });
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
