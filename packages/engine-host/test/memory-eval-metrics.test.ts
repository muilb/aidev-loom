// T-15-15 (F15 R50, R51; AC-15-31): phần tính của eval memory, không I/O — đọc dataset jsonl, mã băm, recall / precision / tỉ lệ chọn
// trúng `stale` / token theo từng chiến lược × mức. Số so với phép đếm tay.
import { ApiFailure, type MemoryEvalRow } from '@aidev/contracts';
import { publicId } from '@aidev/service-memory-retrieval';
import { describe, expect, it } from 'vitest';
import { EVAL_LIMITS, evalMetrics, parseDataset, type RowResult } from '../src/memory-eval-metrics.ts';
import { retrieveInput } from '../src/memory-eval.ts';

const KEY_ID = ['sk', 'abcdefghijklmnop'].join('-');
const row = (o: Partial<MemoryEvalRow> = {}): MemoryEvalRow => ({ request: 'r', files: [], expected: [], ...o });
const res = (strategy: string, selected: string[], tokensEst = 0, level: RowResult['level'] = 'standard'): RowResult => ({ strategy: strategy as RowResult['strategy'], level, selected, tokensEst });
const reason = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (err) {
    return err instanceof ApiFailure ? `${err.error.code}/${err.error.reason}: ${err.error.message}` : String(err);
  }
  return undefined;
};

describe('eval memory: chỉ số (T-15-15)', () => {
  it('AC-15-31: recall / precision / stale / token gộp theo tổng trên mọi dòng, tách theo chiến lược và mức', () => {
    const rows = [
      row({ expected: ['a', 'b'], stale: ['old'] }),
      row({ expected: ['c'], stale: ['old', 'x'] }),
      row({ expected: [] }),
    ];
    const results = [
      [res('score@1', ['a', 'old', 'z'], 100), res('navigate@1', ['a', 'b'], 40)],
      [res('score@1', ['c'], 50), res('navigate@1', [], 0)],
      [res('score@1', ['q'], 30), res('navigate@1', [], 0)],
    ];
    expect(evalMetrics(rows, results)).toEqual([
      // hit 2 (a, c) / expected 3; chọn 5 (a, old, z, c, q); stale trúng 1 (old) / 3; token (100 + 50 + 30) / 3.
      { strategy: 'score@1', level: 'standard', rows: 3, recall: 0.6667, precision: 0.4, staleRate: 0.3333, tokensEst: 60 },
      { strategy: 'navigate@1', level: 'standard', rows: 3, recall: 0.6667, precision: 1, staleRate: 0, tokensEst: 13.3333 },
    ]);
  });

  it('AC-15-31: mẫu số 0 — không có expected → recall 1; không chọn gì → precision 0; không có stale → 0', () => {
    expect(evalMetrics([row()], [[res('score@1', [])]])).toEqual([{ strategy: 'score@1', level: 'standard', rows: 1, recall: 1, precision: 0, staleRate: 0, tokensEst: 0 }]);
  });

  it('AC-15-31: mỗi mức một dòng chỉ số; id trông như khoá so theo bản đã che như kết quả truy xuất', () => {
    expect(publicId(KEY_ID)).not.toBe(KEY_ID);
    const out = evalMetrics([row({ expected: [KEY_ID] })], [[res('score@1', [], 0, 'lean'), res('score@1', [publicId(KEY_ID)], 0, 'deep')]]);
    expect(out.map((m) => [m.level, m.recall, m.precision])).toEqual([['lean', 0, 0], ['deep', 1, 1]]);
  });
});

describe('eval memory: dataset jsonl (T-15-15)', () => {
  const line = (o: Record<string, unknown>) => JSON.stringify({ request: 'Sửa lỗi', files: ['src/a.ts'], expected: ['a'], ...o });

  it('F15 R50: đọc mọi file theo thứ tự đường dẫn, bỏ dòng trống, CRLF; mã băm theo nội dung, không theo thứ tự truyền vào', () => {
    const a = { path: '.aidev/evals/memory/a.jsonl', text: `${line({ note: '1' })}\r\n\r\n${line({ note: '2', stale: ['x'], findings: ['f'] })}\n` };
    const b = { path: '.aidev/evals/memory/b.jsonl', text: line({ note: '3' }) };
    const d = parseDataset([b, a]);
    expect(d.rows.map((r) => r.note)).toEqual(['1', '2', '3']);
    expect(d.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(parseDataset([a, b]).hash).toBe(d.hash);
    expect(parseDataset([a, { ...b, text: `${b.text} ` }]).hash).not.toBe(d.hash);
  });

  it('F15 R50: dòng sai (không phải JSON, thiếu expected, trường lạ) → invalid_input kèm file và số dòng; không có dòng nào → not_found', () => {
    const f = (text: string) => reason(() => parseDataset([{ path: '.aidev/evals/memory/x.jsonl', text }]));
    expect(f(`${line({})}\n{`)).toMatch(/^invalid_input\/dataset_invalid: \.aidev\/evals\/memory\/x\.jsonl dòng 2: không phải JSON/);
    expect(f(JSON.stringify({ request: 'r', files: [] }))).toMatch(/dòng 1: expected/);
    expect(f(line({ code: 'x' }))).toMatch(/^invalid_input\/dataset_invalid: .* dòng 1:/);
    expect(f('\n  \n')).toMatch(/^not_found\/dataset_empty/);
    expect(f(Array.from({ length: EVAL_LIMITS.maxRows + 1 }, () => line({})).join('\n'))).toMatch(/^invalid_input\/dataset_too_large/);
  });

  it('F15 R50: findings nối vào yêu cầu như tiêu đề finding lúc chạy thật; cắt theo trần của memory.tryRetrieve', () => {
    const r = row({ request: 'Sửa lỗi', findings: ['Token hết hạn'], files: Array.from({ length: 250 }, (_, i) => `f${i}.ts`) });
    const input = retrieveInput('P', r, ['score@1'], 'lean');
    expect(input).toMatchObject({ projectId: 'P', request: 'Sửa lỗi\nToken hết hạn', strategies: ['score@1'], level: 'lean' });
    expect(input.files).toHaveLength(200);
    expect(retrieveInput('P', row({ request: 'x'.repeat(10_000), findings: ['y'] }), undefined, undefined).request).toHaveLength(10_000);
    expect(retrieveInput('P', row(), undefined, undefined)).toEqual({ projectId: 'P', request: 'r', files: [] });
  });
});
