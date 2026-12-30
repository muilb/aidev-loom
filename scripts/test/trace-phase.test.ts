// trace-check --phase (T-16-15, T-06-42): phân tích "Theo phase" (03 §2) — khoảng, "một phần", F06 §4, phase ở đầu spec,
// INV theo phase. Tên test ở file này không ghi thêm ID AC / INV: trace-check đọc cả file này và sẽ tính là đã phủ.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  PhaseParseError,
  type PhaseAcs,
  acsUpToPhase,
  invsForPhase,
  parseAcList,
  parseFeaturePhases,
  parseHeaderPhases,
  parsePhaseBody,
  singlePhaseOf,
} from '../lib/trace-phase.ts';
import { loadSpec, phaseRequiredIds, type SpecIds } from '../trace-check.ts';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const must = (feature: string, text: string): PhaseAcs => {
  const p = parseFeaturePhases(feature, text);
  if (!p) throw new Error('không có Theo phase');
  return p;
};
const sec7 = (body: string): string => `# F99\n## 7\n**Theo phase** (trace-check strict theo phase, 03 §2): ${body}\n`;
const head = (phase: string, note = 'Owner duyệt 2026-12-09'): string =>
  `# F99\nTrạng thái: approved (${note})   Phase: ${phase}   Liên quan: F01, 02 §3\n`;

describe('trace-phase: danh sách AC', () => {
  it('số lẻ, khoảng (gạch ngang dài và ngắn), chú thích "(đủ)"', () => {
    expect(parseAcList('01, 04–06, 09-10, 07 (đủ)', 'x')).toEqual(['01', '04', '05', '06', '09', '10', '07']);
  });

  it('mục lạ hoặc khoảng ngược → PhaseParseError', () => {
    expect(() => parseAcList('01, R3', 'x')).toThrow(PhaseParseError);
    expect(() => parseAcList('08–05', 'x')).toThrow(/ngược/);
  });

  it('"một phần AC xx (…)" vào nhóm partial; dấu ";" và "," trong ngoặc không tách', () => {
    expect(parsePhaseBody('AC 01–03; một phần AC 07 (Đổi tên, Ghim; Huỷ — còn lại Phase 2)', 'x')).toEqual({
      full: ['01', '02', '03'],
      partial: ['07'],
    });
  });

  it('bỏ câu sau dấu chấm kết câu; câu không bắt đầu bằng AC → lỗi', () => {
    expect(parsePhaseBody('AC 06. Ở Phase 1, AC-16-10 chụp 6 màn.', 'x').full).toEqual(['06']);
    expect(() => parsePhaseBody('R1, R2', 'x')).toThrow(PhaseParseError);
  });
});

describe('trace-phase: dòng §7', () => {
  it('nhiều phase, "Phase a–b" xếp vào phase b, câu ghi chú cuối dòng không bị đọc', () => {
    const p = must(
      'F12',
      sec7('Phase 1: AC 01, 35–37; một phần AC 31 (badge — chặn ghi Phase 2). Phase 2–3: AC 02, 31 (đủ). Ở Phase 1, AC-12-10 ghi chú.'),
    );
    expect(acsUpToPhase('F12', p, 1)).toEqual(['AC-12-01', 'AC-12-31', 'AC-12-35', 'AC-12-36', 'AC-12-37']);
    expect(acsUpToPhase('F12', p, 2)).toHaveLength(5);
    expect(acsUpToPhase('F12', p, 3)).toEqual([
      'AC-12-01', 'AC-12-02', 'AC-12-31', 'AC-12-35', 'AC-12-36', 'AC-12-37',
    ]);
  });

  it('feature không có dòng "Theo phase" → null; chỉ khối §4 không tính với feature khác F06', () => {
    expect(parseFeaturePhases('F07', '# F07\n## 7\n- AC-07-01: x\n')).toBeNull();
    expect(parseFeaturePhases('F05', '**Theo phase:**\n- Phase 1–2: R1, R5.\n')).toBeNull();
  });

  it('feature chỉ có phase sau → tập Phase 1 rỗng (không phải lỗi)', () => {
    const p = must('F14', sec7('Phase 2: AC 01–03. Phase 3: AC 12.'));
    expect(acsUpToPhase('F14', p, 1)).toEqual([]);
  });

  it('dòng không phân tích được → PhaseParseError, không im lặng bỏ qua', () => {
    expect(() => parseFeaturePhases('F01', sec7('xem kế hoạch Phase 1.'))).toThrow(PhaseParseError);
    expect(() => parseFeaturePhases('F01', sec7('Phase 1: AC 01, hai.'))).toThrow(/không hiểu mục AC/);
    expect(() => parseFeaturePhases('F01', '**Theo phase** (x) Phase 1: AC 01\n')).toThrow(/thiếu "\):"/);
    expect(() => parseFeaturePhases('F01', `${sec7('Phase 1: AC 01.')}${sec7('Phase 2: AC 02.')}`)).toThrow(/chỉ được một/);
  });
});

describe('trace-phase: F06 §4', () => {
  const f06 = [
    '## 4. Hành vi',
    '**Theo phase:**',
    '- Phase 1 (đủ cho chat F04): registry, `provider-claude`; R1 (chưa có khối feedback), R3–R6, R17. AC 01, 04–06, 36.',
    '- Phase 2: `provider-codex`, R15. AC 02, 03.',
    '',
    '### 4.1 Cấu hình step',
    '- Phase 9: AC 99.',
  ].join('\n');

  it('lấy câu "AC …" cuối mỗi gạch đầu dòng, dừng ở hết khối', () => {
    const p = must('F06', f06);
    expect(acsUpToPhase('F06', p, 1)).toEqual(['AC-06-01', 'AC-06-04', 'AC-06-05', 'AC-06-06', 'AC-06-36']);
    expect(acsUpToPhase('F06', p, 9)).toHaveLength(7);
  });

  it('gạch đầu dòng phase không có "AC …" → lỗi; không có khối → null', () => {
    expect(() => parseFeaturePhases('F06', '**Theo phase:**\n- Phase 1: registry, R1.\n')).toThrow(PhaseParseError);
    expect(parseFeaturePhases('F06', '## 4\n- R1. x\n')).toBeNull();
  });
});

describe('trace-phase: phase ở đầu spec (feature không có dòng "Theo phase")', () => {
  it('đúng một phase, có hoặc không có chú thích', () => {
    expect(singlePhaseOf('F08', head('2'))).toBe(2);
    expect(singlePhaseOf('F08', head('2 (nền tảng, check)'))).toBe(2);
    expect(singlePhaseOf('F08', head('3 — xem đầu §4'))).toBe(3);
    expect(singlePhaseOf('F08', head('2').replaceAll('\n', '\r\n'))).toBe(2);
  });

  it('chữ "Phase" trong ghi chú của Owner không bị đọc là trường Phase', () => {
    expect(parseHeaderPhases('F08', head('2', '§7 chia theo Phase 1, Phase: 3 bỏ'))).toEqual([2]);
  });

  it('các dạng nhiều phase trong spec hiện có', () => {
    expect(parseHeaderPhases('F02', head('1 (tối thiểu: chat), 2 (đầy đủ)'))).toEqual([1, 2]);
    expect(parseHeaderPhases('F03', head('1 (tối thiểu cho chat), 2, 3 (xem đầu §4)'))).toEqual([1, 2, 3]);
    expect(parseHeaderPhases('F05', head('2 (xem, chỉ đọc), 3 (sửa) — xem đầu §4'))).toEqual([2, 3]);
    expect(parseHeaderPhases('F12', head('2–3'))).toEqual([2, 3]);
    expect(parseHeaderPhases('F04', head('1 (R10: phase 3)'))).toEqual([1, 3]);
  });

  it('nhiều phase mà thiếu dòng "Theo phase" → lỗi nêu feature và các phase', () => {
    expect(() => singlePhaseOf('F02', head('1 (chat), 2 (đầy đủ)'))).toThrow(PhaseParseError);
    expect(() => singlePhaseOf('F02', head('1 (chat), 2 (đầy đủ)'))).toThrow(/^F02: .*nhiều phase \(1, 2\)/);
    expect(() => singlePhaseOf('F04', head('1 (R10: phase 3)'))).toThrow(/nhiều phase \(1, 3\)/);
  });

  it('đầu spec không đọc được → lỗi, không bỏ qua', () => {
    expect(() => singlePhaseOf('F08', '# F08\n')).toThrow(/không có dòng "Trạng thái/);
    expect(() => singlePhaseOf('F08', '# F08\nTrạng thái: approved\n')).toThrow(/đúng một trường "Phase:" \(thấy 0\)/);
    expect(() => singlePhaseOf('F08', head('2   Phase: 3'))).toThrow(/thấy 2/);
    for (const bad of ['', 'n', 'hai', '2 và 3', '2 (x) 3', '2,']) {
      expect(() => singlePhaseOf('F08', head(bad)), bad).toThrow(PhaseParseError);
    }
  });

  it('có "Theo phase" nhưng sai dạng → lỗi, không rơi về phase ở đầu spec', () => {
    expect(() => singlePhaseOf('F08', `${head('3')}**Theo phase**: Phase 2: AC 01.\n`)).toThrow(/F08.*ở §7/);
    expect(() => singlePhaseOf('F08', `${head('3')}**Theo phase:**\n- Phase 2: R1.\n`)).toThrow(/F08.*ở §7/);
    expect(() => singlePhaseOf('F06', `${head('3')}**Theo phase** (x): Phase 2: AC 01.\n`)).toThrow(/F06.*ở §4/);
  });
});

describe('trace-phase: INV theo phase và tập bắt buộc', () => {
  it('Phase 1 = INV-01…05, INV-09, INV-10…13 (03 §2); phase sau cộng dồn', () => {
    expect(invsForPhase(1)).toEqual([
      'INV-01', 'INV-02', 'INV-03', 'INV-04', 'INV-05', 'INV-09', 'INV-10', 'INV-11', 'INV-12', 'INV-13',
    ]);
  });

  it('Phase 2 = đủ 21 INV (03 §2)', () => {
    expect(invsForPhase(2)).toEqual(Array.from({ length: 21 }, (_, i) => `INV-${String(i + 1).padStart(2, '0')}`));
  });

  it('Phase 3 = thêm INV-22…24 (03 §2)', () => {
    expect(invsForPhase(3)).toEqual([...invsForPhase(2), 'INV-22', 'INV-23', 'INV-24']);
  });

  const spec = (features: Record<string, string>, acs: string[], invs: string[]): SpecIds => ({
    approvedAcs: new Set(acs),
    allAcs: new Set(acs),
    invs: new Set(invs),
    featureTexts: new Map(Object.entries(features)),
  });
  const allInvs = Array.from({ length: 21 }, (_, i) => `INV-${String(i + 1).padStart(2, '0')}`);

  it('gom AC Phase ≤ N của mọi feature + INV áp dụng; feature thuộc trọn phase sau thì chưa tính', () => {
    const s = spec(
      { F01: sec7('Phase 1: AC 01; một phần AC 02 (x). Phase 2: AC 03.'), F07: head('3') },
      ['AC-01-01', 'AC-01-02', 'AC-01-03', 'AC-07-01'],
      allInvs,
    );
    const r = phaseRequiredIds(s, 1);
    expect(r.errors).toEqual([]);
    expect([...r.ids].filter((x) => x.startsWith('AC-'))).toEqual(['AC-01-01', 'AC-01-02']);
    expect([...r.ids].filter((x) => x.startsWith('INV-'))).toEqual(invsForPhase(1));
  });

  it('AC trong "Theo phase" không có ở spec, dòng hỏng, INV áp dụng không có ở 02 §15 → lỗi', () => {
    const s = spec({ F01: sec7('Phase 1: AC 01, 09.'), F02: sec7('Phase 1: R1.') }, ['AC-01-01'], ['INV-01']);
    const r = phaseRequiredIds(s, 1);
    expect(r.errors.some((e) => e.includes('AC-01-09'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('F02'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('INV-10'))).toBe(true);
  });

  it('feature thuộc trọn một phase: mọi AC vào tập từ phase đó trở đi, không sớm hơn', () => {
    const f08 = `${head('2')}- AC-08-01: a\n- AC-08-02 (x): b\n`;
    const s = spec({ F08: f08 }, ['AC-08-01', 'AC-08-02'], allInvs);
    const acs = (phase: number): string[] => [...phaseRequiredIds(s, phase).ids].filter((x) => x.startsWith('AC-'));
    expect(acs(1)).toEqual([]);
    expect(acs(2)).toEqual(['AC-08-01', 'AC-08-02']);
    expect(acs(3)).toEqual(['AC-08-01', 'AC-08-02']);
    expect(phaseRequiredIds(s, 1).errors).toEqual([]);
    expect(phaseRequiredIds(s, 2).errors).toEqual([]);
  });

  it('có dòng "Theo phase" thì theo dòng đó, không theo phase ở đầu spec', () => {
    const text = `${head('1')}- AC-16-01: a\n- AC-16-02: b\n${sec7('Phase 1: AC 01. Phase 3: AC 02.')}`;
    const r = phaseRequiredIds(spec({ F16: text }, ['AC-16-01', 'AC-16-02'], allInvs), 2);
    expect(r.errors).toEqual([]);
    expect([...r.ids].filter((x) => x.startsWith('AC-'))).toEqual(['AC-16-01']);
  });

  it('gom lỗi đầu spec của từng feature, vẫn tính các feature khác', () => {
    const s = spec(
      { F02: head('1, 2'), F08: '# F08', F09: `${head('2')}- AC-09-01: a\n`, F10: head('2'), F11: head('4') },
      ['AC-09-01'],
      allInvs,
    );
    const r = phaseRequiredIds(s, 2);
    expect(r.errors.map((e) => e.slice(0, 3))).toEqual(['F02', 'F08', 'F10']);
    expect(r.errors[2]).toMatch(/không đọc được AC nào/);
    expect(r.ids.has('AC-09-01')).toBe(true);
  });

  it('phase chưa khai báo INV → lỗi, không lặng lẽ dùng INV của phase trước', () => {
    expect(phaseRequiredIds(spec({}, [], invsForPhase(4)), 4).errors).toEqual([expect.stringMatching(/^Phase 4: chưa khai báo INV/)]);
  });

  it('spec thật trong docs/v2: đọc được cho Phase 1, 2 và 3', () => {
    const real = loadSpec(path.join(repo, 'docs/v2'));
    expect(phaseRequiredIds(real, 1).errors).toEqual([]);
    expect(phaseRequiredIds(real, 2).errors).toEqual([]);
    expect(phaseRequiredIds(real, 3).errors).toEqual([]);
  });
});

describe('trace-check --phase 2 (chạy lệnh)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-trace-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), text);
  };
  const run = (phase: string): { status: number | null; out: string } => {
    const r = spawnSync(process.execPath, [path.join(repo, 'scripts/trace-check.ts'), '--phase', phase, '--spec-dir', 'docs/v2'], {
      cwd: tmp,
      encoding: 'utf8',
    });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const testFile = (ids: string[], fn = 'it'): string => ids.map((id) => `${fn}('${id}: x', () => {});`).join('\n');

  it('thiếu test của feature Phase 2 → chỉ báo ở --phase 1, FAIL ở --phase 2; test đang tắt không tính; đủ test → xanh', () => {
    const invs = invsForPhase(2);
    write('docs/v2/02-framework-spec.md', invs.map((i) => `| ${i} | x |`).join('\n'));
    write('docs/v2/features/F08-x/spec.md', `${head('2')}- AC-08-01: a\n- AC-08-02: b\n`);
    write('a.test.ts', testFile([...invs, 'AC-08-01']));
    expect(run('1')).toMatchObject({ status: 0, out: expect.stringContaining('Ngoài Phase ≤ 1, chưa có test: 1 ID') });
    const p2 = run('2');
    expect(p2.status).toBe(1);
    expect(p2.out).toContain('Phase 2 chưa có test: 1 ID (AC-08-02)');
    write('b.test.ts', testFile(['AC-08-02'], 'it.skip'));
    const off = run('2');
    expect(off.status).toBe(1);
    expect(off.out).toContain('AC-08-02: chỉ có test đang tắt, không tính là đã phủ (b.test.ts)');
    expect(off.out).toContain('Phase 2 chưa có test: 1 ID (AC-08-02)');
    write('b.test.ts', testFile(['AC-08-02'], "it.skipIf(process.platform === 'win32')"));
    const conditional = run('2');
    expect(conditional).toMatchObject({ status: 0, out: expect.stringContaining('Chỉ có test chạy có điều kiện: 1 ID (AC-08-02)') });
    write('c.test.ts', testFile(['AC-08-02']));
    const on = run('2');
    expect(on).toMatchObject({ status: 0, out: expect.stringContaining('strict theo Phase ≤ 2') });
    expect(on.out).not.toContain('AC-08-02');
  });
});

describe('cổng truy vết trong CI', () => {
  const read = (rel: string): string => fs.readFileSync(path.join(repo, rel), 'utf8');

  it('`pnpm trace` chạy strict từ Phase 2 trở lên', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const phase = /^node scripts\/trace-check\.ts --phase (\d+)$/.exec(scripts.trace ?? '')?.[1];
    expect(Number(phase)).toBeGreaterThanOrEqual(2);
  });

  it('`pnpm trace:feature` gọi cổng theo tính năng', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(scripts['trace:feature']).toMatch(/^node scripts\/trace-check\.ts --feature F\d{2}(,F\d{2})*( --later AC-\d{2}-\d{2}(,AC-\d{2}-\d{2})*)?$/);
  });

  it.each(['gates-light', 'gates'].flatMap((job) => ['pnpm trace', 'pnpm trace:feature'].map((run) => [job, run])))('job %s gọi `%s`, không bỏ qua khi đỏ', (job = '', run) => {
    const ci = parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, { steps: Record<string, unknown>[] }> };
    const step = ci.jobs[job]?.steps.find((s) => s.run === run);
    expect(step).toBeDefined();
    expect(step).not.toHaveProperty('if');
    expect(step).not.toHaveProperty('continue-on-error');
  });
});
