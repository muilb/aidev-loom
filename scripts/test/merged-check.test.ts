// Chia bộ test Windows cho hai job (03 §5.1): báo cáo gộp phải đủ mọi file, và job `gates` không bao giờ xanh khi một phần chưa xanh.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { mergedProblems } from '../merged-check.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILES = [
  'packages/kernel/src/a.ts', 'packages/kernel/test/a.test.ts', 'packages/services/board/src/b.ts', 'apps/ui/src/c.test.tsx',
  'apps/desktop/e2e/d.test.ts', 'docs/x.test.ts', 'packages/contracts/src/e.ts',
];
const RAN = ['packages/kernel/test/a.test.ts', 'apps/ui/src/c.test.tsx'];
const MEASURED = new Map([['packages/kernel/src/a.ts', 3], ['packages/services/board/src/b.ts', 1]]);

describe('báo cáo gộp', () => {
  it('đủ file test và đủ gói phải xét → không có lỗi; e2e và file ngoài thư mục test không tính', () => {
    expect(mergedProblems(FILES, { ran: RAN, measured: MEASURED })).toEqual([]);
  });

  it('thiếu một phần, hay một file chạy hai lần → nêu ra', () => {
    expect(mergedProblems(FILES, { ran: RAN.slice(0, 1), measured: MEASURED })).toEqual(['apps/ui/src/c.test.tsx: không phần nào chạy file test này']);
    expect(mergedProblems(FILES, { ran: [...RAN, ...RAN.slice(1)], measured: MEASURED })).toEqual(['1 file test chạy hai lần']);
  });

  it('gói phải xét không có số đo, hoặc số đo là 0 dòng → nêu ra, dù Vitest coi là đạt ngưỡng', () => {
    expect(mergedProblems(FILES, { ran: RAN, measured: new Map([['packages/kernel/src/a.ts', 0]]) })).toEqual([
      'packages/kernel: không có số đo coverage', 'packages/services/board: không có số đo coverage',
    ]);
    expect(mergedProblems(RAN, { ran: RAN, measured: MEASURED })).toEqual(['không tìm thấy gói nào phải xét coverage']);
  });
});

describe('hai job trong ci.yml', () => {
  interface Step { name?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; 'continue-on-error'?: unknown }
  interface Job { name: string; 'runs-on': string; if: string; needs: unknown; steps: Step[]; strategy?: { matrix: { shard: number[] } }; 'continue-on-error'?: unknown }
  const { jobs } = parse(fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, Job> };
  const test = jobs['gates-test'];
  const gates = jobs['gates'];

  it('hai phần là đúng 1/2 và 2/2 của cả bộ, không lọc gì thêm', () => {
    const { shard = [] } = test?.strategy?.matrix ?? {};
    expect(shard).toEqual([1, 2]);
    const runs = test?.steps.filter((s) => s.run?.startsWith('pnpm test')) ?? [];
    expect(runs.map((s) => s.run)).toEqual(['pnpm test:coverage --shard=${{ matrix.shard }}/2 --reporter=default --reporter=blob --outputFile.blob=blob-reports/${{ matrix.shard }}.json']);
  });

  it('`gates` giữ tên check bắt buộc, luôn chạy khi phải test, và đỏ khi cổng tĩnh hay một phần test đỏ, bị huỷ hay bị bỏ qua', () => {
    expect(gates).toMatchObject({ name: 'gates (windows-latest)', needs: ['scope', 'gates-light', 'gates-test'], if: "${{ always() && needs.scope.outputs.gates_windows != 'false' }}" });
    expect(gates?.steps[0]).toMatchObject({ if: "${{ needs.gates-light.result != 'success' || needs.gates-test.result != 'success' }}", run: expect.stringMatching(/\nexit 1\n$/) });
    // Hai job xét cùng một điều kiện: không có trường hợp phần test bị bỏ qua mà `gates` vẫn cần chạy.
    expect(test?.if).toBe(gates?.if.replace('always()', '!cancelled()'));
  });

  it('`gates` gộp rồi mới xét ngưỡng và kiểm đủ file; không bước nào của hai job được qua khi đỏ', () => {
    const runs = gates?.steps.map((s) => s.run) ?? [];
    expect(runs.indexOf('pnpm test:merged')).toBe(runs.indexOf('pnpm test:merge') + 1);
    expect(runs.indexOf('pnpm test:merge')).toBeGreaterThan(gates?.steps.findIndex((s) => s.uses?.startsWith('actions/download-artifact')) ?? Infinity);
    for (const job of [test, gates]) expect(job).not.toHaveProperty('continue-on-error');
    for (const s of [...(test?.steps ?? []), ...(gates?.steps ?? [])]) expect(s).not.toHaveProperty('continue-on-error');
    for (const s of gates?.steps.filter((x) => x.run?.startsWith('pnpm test')) ?? []) expect(s).not.toHaveProperty('if');
  });

  it('bản cài trạm được đóng gói rồi chạy thử trên Windows đúng một lần mỗi lượt', () => {
    const pack = Object.entries(jobs).filter(([, j]) => String(j['runs-on']).startsWith('windows'))
      .flatMap(([name, j]) => j.steps.filter((s) => s.run?.includes('@aidev/station run package')).map((s) => ({ name, if: s.if, parts: j.strategy?.matrix })));
    expect(pack).toEqual([{ name: 'gates', if: undefined, parts: undefined }]);
  });

  it('các cổng tĩnh đã bỏ khỏi Windows đều còn ở `gates-light`', () => {
    expect(jobs['gates-light']).not.toHaveProperty('if');
    const light = jobs['gates-light']?.steps.filter((s) => !s.if && !('continue-on-error' in s)).map((s) => s.run) ?? [];
    expect(light).toEqual(expect.arrayContaining(['typecheck', 'lint', 'deps', 'size', 'i18n', 'trace', 'trace:feature', 'secrets', 'audit:prod'].map((n) => `pnpm ${n}`)));
  });
});
