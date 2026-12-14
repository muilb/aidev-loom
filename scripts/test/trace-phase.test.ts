// trace-check --phase (T-16-15): phân tích "Theo phase" (03 §2) — khoảng, "một phần", F06 §4, INV theo phase.
import { describe, expect, it } from 'vitest';
import {
  PhaseParseError,
  type PhaseAcs,
  acsUpToPhase,
  invsForPhase,
  parseAcList,
  parseFeaturePhases,
  parsePhaseBody,
} from '../lib/trace-phase.ts';
import { phaseRequiredIds, type SpecIds } from '../trace-check.ts';

const must = (feature: string, text: string): PhaseAcs => {
  const p = parseFeaturePhases(feature, text);
  if (!p) throw new Error('không có Theo phase');
  return p;
};
const sec7 = (body: string): string => `# F99\n## 7\n**Theo phase** (trace-check strict theo phase, 03 §2): ${body}\n`;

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

  it('feature không có dòng "Theo phase" → null (bỏ qua); chỉ khối §4 không tính với feature khác F06', () => {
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

describe('trace-phase: INV theo phase và tập bắt buộc', () => {
  it('Phase 1 = INV-01…05, INV-09, INV-10…13 (03 §2); phase sau cộng dồn', () => {
    expect(invsForPhase(1)).toEqual([
      'INV-01', 'INV-02', 'INV-03', 'INV-04', 'INV-05', 'INV-09', 'INV-10', 'INV-11', 'INV-12', 'INV-13',
    ]);
    expect(invsForPhase(2)).toEqual(invsForPhase(1));
  });

  const spec = (features: Record<string, string>, acs: string[], invs: string[]): SpecIds => ({
    approvedAcs: new Set(acs),
    allAcs: new Set(acs),
    invs: new Set(invs),
    featureTexts: new Map(Object.entries(features)),
  });
  const allInvs = Array.from({ length: 13 }, (_, i) => `INV-${String(i + 1).padStart(2, '0')}`);

  it('gom AC Phase ≤ N của mọi feature + INV áp dụng; feature không có dòng thì bỏ qua', () => {
    const s = spec(
      { F01: sec7('Phase 1: AC 01; một phần AC 02 (x). Phase 2: AC 03.'), F07: '# F07' },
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
});
