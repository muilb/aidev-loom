// Khối của app trong mô tả PR (F10 R8b, AC-10-32; T-10-43).
import { describe, expect, it } from 'vitest';
import { LAST_BLOCK_SQL, lastBlockHash, prBlock, withBlock } from '../src/runner/pr-block.ts';
import { openPhase1Db } from './helpers/phase1-db.ts';

const old = prBlock('## Nguồn gốc (aidev)\n\n- Commit: `1`\n');
const next = prBlock('## Nguồn gốc (aidev)\n\n- Commit: `2`\n');

describe('withBlock', () => {
  it('AC-10-32: thay đúng khối app viết lần trước; chữ trước và sau giữ nguyên từng byte, kể cả \\r\\n và dấu cách cuối dòng', () => {
    const [before, after] = ['Trước  \r\n\r\n', '\r\n\r\n  Sau\t\r\n'];
    expect(withBlock(before + old.text + after, next, old.hash)).toBe(before + next.text + after);
    // Sửa trên web GitHub: cả mô tả đổi sang `\r\n`, khối vẫn là khối cũ.
    expect(withBlock(before + old.text.replaceAll('\n', '\r\n') + after, next, old.hash)).toBe(before + next.text + after);
  });

  it.each([
    ['chưa có khối', 'chữ cũ', old.hash],
    ['khối đã bị sửa', `a\n${old.text.replace('Commit', 'commit')}\nb`, old.hash],
    ['không biết khối lần trước', `a\n${old.text}\nb`, null],
    ['khối thiếu dòng đóng', `a\n${old.text.replace('<!-- aidev:end -->', '')}`, old.hash],
    ['dòng đánh dấu nằm giữa câu', `a ${old.text} b`, old.hash],
  ])('AC-10-32: %s → để nguyên, thêm khối mới vào cuối; lần sau chỉ thay khối mới đó', (_name, body, last) => {
    const once = withBlock(body, next, last);
    expect(once).toBe(`${body}\n\n${next.text}`);
    const third = prBlock('- Commit: `3`');
    expect(withBlock(once, third, next.hash)).toBe(`${body}\n\n${third.text}`);
  });

  it('chạy lại khi khối mới đã được ghi → không đổi gì; hai bản giống nhau → chỉ thay bản cuối; mô tả trống → chỉ có khối', () => {
    expect(withBlock(`a\n${next.text}\nb`, next, old.hash)).toBe(`a\n${next.text}\nb`);
    expect(withBlock(`${old.text}\n\n${old.text}`, next, old.hash)).toBe(`${old.text}\n\n${next.text}`);
    expect(withBlock('', next, null)).toBe(next.text);
  });
});

it('T-10-51, AC-10-32: khối gần nhất của đúng PR, ở phiên nào cũng thấy; tìm phiên qua chỉ mục theo link, event PR hỏng thì bỏ qua', () => {
  const db = openPhase1Db();
  const url = (n: number) => `https://example.invalid/pr/${n}`;
  const hash = (c: string) => c.repeat(64);
  db.exec("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{}', 1)");
  let n = 0;
  const event = (session: string, type: string, payload: string) =>
    db.prepare("INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (1, ?, ?, 'system', ?, 'k', 'p', 'h', 'm')").run(session, type, payload);
  const add = (type: string, pr: number, block: string, payload = JSON.stringify({ url: url(pr) })) => {
    const id = `s${++n}`;
    db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, 'w', 't', '{}', 'succeeded', 1, 1)").run(id, n);
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`r${n}`, id, JSON.stringify({ kind: 'pr', url: url(pr), bodyBlockHash: hash(block), pushedSha: 'a'.repeat(40) }));
    event(id, type, payload);
  };
  add('pr_created', 1, '1');
  add('pr_updated', 1, '2');
  add('pr_created', 2, '3');
  add('step_result', 1, '4');
  add('pr_updated', 1, '5', '{hỏng');
  expect([1, 2, 3].map((pr) => lastBlockHash(db, url(pr)))).toEqual([hash('2'), hash('3'), null]);
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${LAST_BLOCK_SQL}`).all<{ detail: string }>('u', 'u').map((r) => r.detail);
  expect(plan.filter((d) => d.includes(' events '))).toEqual(['SEARCH events USING INDEX events_pr_url (<expr>=?)']);
  db.close();
});
