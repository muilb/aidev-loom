// T-09-05: `finding.dismiss` / `finding.reopen` (F09 R12, 02 §10.3) qua router của engine thật: lý do ≥ 10 ký tự,
// vòng đời (dismiss chỉ từ open / reopened / marked_resolved, reopen chỉ từ dismissed, khác → conflict), event
// `actor=user` cùng transaction, không đổi state session (`failed: stuck` resume được ngay), dismissed không vào feedback.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, COMMENT_MAX_CHARS, type Finding } from '@aidev/contracts';
import { eventText, runtimeOf, stepRegistry, type StepType } from '@aidev/kernel';
import { createFindingsPort } from '@aidev/service-findings';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const WORKFLOW = `schema: aidev/workflow@1
id: stuck-flow
title: Kẹt
steps:
  - id: review
    uses: check
    with: { checks: [unit] }
`;
const MESSAGES = ['a', 'b', 'c', 'd', 'e'].map((m) => `lỗi ${m}`);
const REPORTED: Finding[] = MESSAGES.map((message, i) => ({ file: 'src/a.ts', line: i + 1, severity: 'major', message, source: 'review' }));
/** Bước thử thế chỗ `check` (danh mục chỉ nhận step type đã đăng ký, 02 §3.8 quy tắc 2): báo 5 finding rồi `failed: stuck` (F07 R6). */
const STUCK: StepType = {
  id: 'check', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
  run: () => Promise.resolve({ status: 'failed', reason: 'stuck', findings: REPORTED }),
};

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot() {
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'stuck-flow.yaml'), WORKFLOW);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', workflowsDir: dir });
  engines.push(engine);
  const rt = runtimeOf(engine.services);
  if (!rt) throw new Error('chưa gắn runtime');
  rt.steps = stepRegistry([...BUILTIN_STEP_TYPES.filter((s) => s.id !== STUCK.id), STUCK]);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string; fieldErrors?: Record<string, string> };
    };
  const db = engine.services.db;
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId })).toMatchObject({ ok: true, output: state }), { timeout: 10_000, interval: 20 });
  const created = await call('command', 'session.create', { workflowId: 'stuck-flow', request: 'thử bỏ qua finding' });
  const sessionId = (created.output as { session: { id: string } }).session.id;
  await waitState(sessionId, { state: 'failed', stateReason: 'step_failed', resumable: true });
  const rows = db.prepare('SELECT id, message, state, resolution_note AS note FROM findings WHERE session_id = ? ORDER BY message')
    .all<{ id: string; message: string; state: string; note: string | null }>(sessionId);
  const ids = rows.map((r) => r.id);
  const state = (id: string | undefined) => db.prepare('SELECT state, resolution_note AS note FROM findings WHERE id = ?').get<{ state: string; note: string | null }>(id ?? '');
  const events = (type: string) =>
    db.prepare('SELECT actor, session_id AS s, payload_json AS p FROM events WHERE type = ? ORDER BY id').all<{ actor: string; s: string; p: string }>(type)
      .map((e) => ({ actor: e.actor, sessionId: e.s, ...(JSON.parse(e.p) as Record<string, unknown>) }));
  return { engine, call, db, sessionId, ids, state, events, waitState };
}

const REASON = 'false positive: biến đã được kiểm tra ở middleware';

describe('service-findings: finding.dismiss / finding.reopen (T-09-05, F09 R12)', () => {
  it('AC-09-10: thiếu lý do / lý do < 10 ký tự → invalid_input, không đổi gì; đủ lý do → dismissed + event finding_dismissed actor=user', async () => {
    const { call, ids, state, events, sessionId } = await boot();
    const [id] = ids;
    expect(await call('command', 'finding.dismiss', { findingId: id })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await call('command', 'finding.dismiss', { findingId: id, reason: '   ngắn   ' })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(state(id)).toEqual({ state: 'open', note: null });
    expect(events('finding_dismissed')).toEqual([]);
    expect(await call('command', 'finding.dismiss', { findingId: id, reason: `  ${REASON}  ` })).toEqual(expect.objectContaining({ ok: true, output: { ok: true } }));
    expect(state(id)).toEqual({ state: 'dismissed', note: REASON });
    expect(events('finding_dismissed')).toEqual([{ actor: 'user', sessionId, findingId: id, reason: REASON }]);
    const page = await call('query', 'session.findings', { sessionId, states: ['dismissed'] });
    expect(page.output).toMatchObject({ items: [{ id, state: 'dismissed', note: REASON }], nextCursor: null });
    expect(await call('command', 'finding.dismiss', { findingId: '01JFZZZZZZZZZZZZZZZZZZZZZZ', reason: REASON }))
      .toMatchObject({ ok: false, error: { code: 'not_found', reason: 'finding_not_found' } });
  });

  it('02 §10.3: dismiss chỉ từ open / reopened / marked_resolved; resolved / merged_into / dismissed → conflict; reopen chỉ từ dismissed', async () => {
    const { call, db, ids, state, events, sessionId } = await boot();
    const [open, reopened, marked, resolved, merged] = ids;
    const set = (id: string | undefined, s: string) => db.prepare('UPDATE findings SET state = ? WHERE id = ?').run(s, id ?? '');
    set(reopened, 'reopened');
    set(marked, 'marked_resolved');
    set(resolved, 'resolved');
    db.prepare(`UPDATE findings SET state = 'merged_into', merged_into = ? WHERE id = ?`).run(open ?? '', merged ?? '');
    for (const id of [resolved, merged]) {
      expect(await call('command', 'finding.dismiss', { findingId: id, reason: REASON })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'state' } });
    }
    for (const id of [open, reopened, marked]) {
      expect(await call('command', 'finding.reopen', { findingId: id })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'state' } });
      expect(await call('command', 'finding.dismiss', { findingId: id, reason: REASON })).toMatchObject({ ok: true });
      expect(state(id)?.state).toBe('dismissed');
    }
    expect(await call('command', 'finding.dismiss', { findingId: open, reason: REASON })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'state' } });
    expect(events('finding_dismissed')).toHaveLength(3);
    expect(state(resolved)?.state).toBe('resolved');
    expect(state(merged)?.state).toBe('merged_into');
    // Mở lại: dismissed → reopened, xoá resolution_note, event finding_reopened actor=user; lý do cũ còn trong event dismissed.
    expect(await call('command', 'finding.reopen', { findingId: open })).toMatchObject({ ok: true, output: { ok: true } });
    expect(state(open)).toEqual({ state: 'reopened', note: null });
    expect(events('finding_reopened')).toEqual([{ actor: 'user', sessionId, findingId: open }]);
    expect(await call('command', 'finding.reopen', { findingId: open })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'state' } });
    // Mở lại rồi bỏ qua lần nữa được (02 §10.3).
    expect(await call('command', 'finding.dismiss', { findingId: open, reason: REASON })).toMatchObject({ ok: true });
  });

  it('F13 R2, F09 R12: lý do dài 8 000 ký tự có dấu → bỏ qua được; bản đủ ở finding, event giữ phần đầu', async () => {
    const { call, ids, state, events } = await boot();
    const long = 'ữ'.repeat(COMMENT_MAX_CHARS);
    expect(await call('command', 'finding.dismiss', { findingId: ids[0], reason: long })).toMatchObject({ ok: true });
    expect(state(ids[0])).toEqual({ state: 'dismissed', note: long });
    expect(events('finding_dismissed')).toEqual([expect.objectContaining({ findingId: ids[0], reason: eventText(long) })]);
    expect(eventText(long)).not.toBe(long);
  });

  it('INV-18: finding dismissed không vào feedback; mở lại → vào lại', async () => {
    const { engine, call, db, ids, sessionId } = await boot();
    const [a, b] = ids;
    const sr = db.prepare(`SELECT id FROM step_runs WHERE session_id = ? AND step_id = 'review'`).get<{ id: string }>(sessionId)?.id ?? '';
    for (const id of [a, b]) db.prepare('INSERT INTO step_run_feedback (step_run_id, finding_id) VALUES (?, ?)').run(sr, id ?? '');
    const port = createFindingsPort({ db: engine.services.db });
    expect(port.feedback(sr).map((f) => f.id).sort()).toEqual([a, b].sort());
    await call('command', 'finding.dismiss', { findingId: a, reason: REASON });
    expect(port.feedback(sr).map((f) => f.id)).toEqual([b]);
    await call('command', 'finding.reopen', { findingId: a });
    expect(port.feedback(sr).find((f) => f.id === a)).toMatchObject({ id: a, state: 'reopened' });
  });

  it('F09 R12: không đổi state session; session failed: stuck resume được ngay sau khi bỏ qua', async () => {
    const { call, ids, sessionId, events, waitState } = await boot();
    const before = events('session_state').length;
    for (const id of ids) expect(await call('command', 'finding.dismiss', { findingId: id, reason: REASON })).toMatchObject({ ok: true });
    expect(events('session_state')).toHaveLength(before);
    expect(await call('query', 'session.get', { sessionId })).toMatchObject({ output: { state: 'failed', resumable: true } });
    expect(await call('command', 'session.resume', { sessionId })).toMatchObject({ ok: true });
    await waitState(sessionId, { state: 'failed' });
    expect(events('session_state').length).toBeGreaterThan(before);
  });
});
