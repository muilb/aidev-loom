// T-14-04: bảng điểm built-in (F14 §4.4, R13, R15, R22; ADR-010) — đủ hằng số ngưỡng + chế độ.
import { BUILTIN_DECISION_POINTS, resolveDecision } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { BUILTIN_POINTS, SCOPE_DRIFT_BANDS, builtinPoint } from '../src/index.ts';

describe('service-decisions — bảng điểm built-in (T-14-04)', () => {
  it('đủ mọi điểm của contracts, không thừa', () => {
    expect(Object.keys(BUILTIN_POINTS).sort()).toEqual([...BUILTIN_DECISION_POINTS].sort());
  });

  it('ngưỡng + chế độ ban đầu theo ADR-010 (F14 §4.4)', () => {
    const view = Object.fromEntries(Object.entries(BUILTIN_POINTS).map(([k, v]) => [k, [v.threshold, v.mode, v.type, v.phase]]));
    expect(view).toEqual({
      'approval.scope_drift': [0.7, 'active', 'noul', 2],
      'review.finding_resolved': [0.9, 'shadow', 'noul', 3],
      'review.same_finding': [0.85, 'shadow', 'noul', 3],
      'workflow.route': [0.8, 'active', 'choice', 3],
      'memory.relevant': [null, 'shadow', 'noul', 3],
      'memory.worth_keeping': [null, 'shadow', 'noul', 3],
      'memory.same': [null, 'shadow', 'choice', 3],
      'memory.conflicts': [null, 'shadow', 'noul', 3],
      'memory.still_valid': [null, 'shadow', 'noul', 3],
    });
  });

  it('R15: hướng an toàn khi không chắc — không gộp, chưa xử lý, không gợi ý, không ẩn, không gắn nhãn, `new`', () => {
    const safe = Object.fromEntries(Object.entries(BUILTIN_POINTS).map(([k, v]) => [k, v.safeLabel]));
    expect(safe).toEqual({
      'approval.scope_drift': null,
      'review.finding_resolved': 'no',
      'review.same_finding': 'no',
      'workflow.route': null,
      'memory.relevant': null,
      'memory.worth_keeping': 'no',
      'memory.same': 'new',
      'memory.conflicts': 'no',
      'memory.still_valid': 'no',
    });
  });

  it('nhóm memory (ngân sách con R19), câu hỏi cặp (E7), trần số lần hỏi (F15 R28, R42)', () => {
    expect(Object.entries(BUILTIN_POINTS).filter(([, v]) => v.memory).map(([k]) => k)).toEqual(BUILTIN_DECISION_POINTS.filter((p) => p.startsWith('memory.')));
    expect(Object.entries(BUILTIN_POINTS).filter(([, v]) => v.pair).map(([k]) => k)).toEqual(['review.same_finding']);
    expect(BUILTIN_POINTS['memory.relevant'].maxCalls).toEqual({ per: 'step', n: 3 });
    expect(BUILTIN_POINTS['memory.still_valid'].maxCalls).toEqual({ per: 'session', n: 3 });
  });

  it('R13: dải `scope_drift` khớp resolveDecision với ngưỡng 0.7 (p ≥ 0.7 → yes, p ≤ 0.3 → no, giữa → không chắc)', () => {
    const t = BUILTIN_POINTS['approval.scope_drift'].threshold ?? 0;
    expect(SCOPE_DRIFT_BANDS).toEqual({ drift: t, inScope: 0.3 });
    expect(resolveDecision({ type: 'noul', p: 0.7 }, { threshold: t })).toMatchObject({ outcome: 'accept', label: 'yes' });
    expect(resolveDecision({ type: 'noul', p: 0.3 }, { threshold: t })).toMatchObject({ outcome: 'accept', label: 'no' });
    expect(resolveDecision({ type: 'noul', p: 0.5 }, { threshold: t }).outcome).toBe('uncertain');
  });

  it('builtinPoint: id lạ / `step:` / khoá prototype → undefined', () => {
    expect(builtinPoint('approval.scope_drift')?.threshold).toBe(0.7);
    expect(builtinPoint('step:triage')).toBeUndefined();
    expect(builtinPoint('toString')).toBeUndefined();
  });
});
