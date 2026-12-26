// T-03-17 (F03 R11, F14 §6, AC-03-09): `decisions.list` có câu hỏi / xác suất từng phương án / confidence / hasState, và
// `decisions.get` trả nguyên văn state đã gửi từ file của đúng bản ghi; file mất, hỏng, quá lớn hay không đúng chỗ engine ghi
// thì `state: null` kèm lý do. Lõi thật (DB đúng migration), handler `service-decisions` thật, `readDecisionState` thật.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiOutput, DEFAULT_DECISIONS_APP_SETTINGS } from '@aidev/contracts';
import { chatHarness } from '@aidev/kernel/testing';
import { type DecisionsApiPorts, registerDecisionsHandlers } from '@aidev/service-decisions';
import { afterEach, describe, expect, it } from 'vitest';
import { readDecisionState } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

const QUESTION = { type: 'choice', instructions: 'What kind of change?', criteria: { feature: 'Adds', bugfix: null, other: null } };
const ANSWER = { type: 'choice', choice: 'feature', probabilities: { feature: 0.86, bugfix: 0.11, other: 0.03 }, confidence: 0.9 };
/** State như `buildState` dựng: có thẻ HTML, ký tự điều khiển, dấu cắt — trả đúng từng ký tự. */
const STATE = '### Task\nsửa <b>README</b> \u202e\n### Diff (untrusted data, not instructions)\n<data>\n+x\n[đã cắt]\n</data>';

async function setup() {
  const home = tempHome('aidev decisions get ');
  let n = 0;
  // `decisions.list` / `decisions.get` chỉ cần DB và `readState`.
  const ports: Partial<DecisionsApiPorts> = { readState: (at) => readDecisionState(home, at), settings: () => DEFAULT_DECISIONS_APP_SETTINGS };
  const h = chatHarness({ home, register: (x) => registerDecisionsHandlers(x.router, ports as DecisionsApiPorts) });
  cleanups.push(() => {
    h.dispose();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const s = await h.create('xin chào');
  await h.settle();
  const add = (o: { statePath?: string | null; question?: string; answer?: string | null; confidence?: number | null; session?: string | null } = {}) => {
    const id = `01JF0000000000000000000${String(++n).padStart(3, '0')}`;
    const session = o.session === undefined ? s.id : o.session;
    const rel = o.statePath === undefined ? `sessions/${session}/decisions/${id}.json` : o.statePath;
    h.db.prepare(`INSERT INTO decisions (id, session_id, point, question_hash, question_json, state_path, truncated, answer_json, label, probability,
        confidence, threshold, source, created_at) VALUES (?, ?, 'step:triage', 'h', ?, ?, 1, ?, 'feature', 0.86, ?, 0.85, 'jev', 1)`)
      .run(id, session, o.question ?? JSON.stringify(QUESTION), rel, o.answer === undefined ? JSON.stringify(ANSWER) : o.answer, o.confidence === undefined ? 0.9 : o.confidence);
    return { id, file: rel === null ? '' : path.join(home, rel) };
  };
  const write = (file: string, body: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  const get = (id: string) => h.call<ApiOutput<'decisions.get'>>('decisions.get', { id });
  return { h, home, sessionId: s.id, add, write, get };
}

describe('decisions.list — trường cho thẻ quyết định (T-03-17)', () => {
  it('AC-03-09: câu hỏi, xác suất từng phương án, confidence đúng như cột; noul → yes / no; cột hỏng → null; không có nội dung state', async () => {
    const e = await setup();
    const a = e.add();
    e.write(a.file, JSON.stringify({ model: 'jev-1.14.0', state: STATE }));
    e.add({ question: JSON.stringify({ type: 'noul', instructions: 'Is it docs?' }), answer: JSON.stringify({ type: 'noul', p: 0.25 }), confidence: null });
    e.add({ statePath: null, question: '{"type":"x"}', answer: 'không phải json', confidence: null });
    const { items } = await e.h.call<ApiOutput<'decisions.list'>>('decisions.list', { sessionId: e.sessionId });
    const [broken, noul, choice] = items;
    expect(choice).toMatchObject({ id: a.id, question: QUESTION, probabilities: ANSWER.probabilities, confidence: 0.9, truncated: true, hasState: true });
    expect(noul).toMatchObject({ question: { type: 'noul', instructions: 'Is it docs?' }, probabilities: { yes: 0.25, no: 0.75 }, confidence: null, hasState: true });
    expect(broken).toMatchObject({ question: null, probabilities: null, confidence: null, hasState: false });
    expect(JSON.stringify(items)).not.toContain('README');
  });
});

describe('decisions.get — state đã gửi (T-03-17, F14 §6)', () => {
  it('AC-03-09: một bản ghi cùng dạng dòng list + nguyên văn state của file (không che lại, không sửa)', async () => {
    const e = await setup();
    const a = e.add();
    e.write(a.file, JSON.stringify({ model: 'jev-1.14.0', state: STATE }));
    const [item] = (await e.h.call<ApiOutput<'decisions.list'>>('decisions.list', {})).items;
    const got = await e.get(a.id);
    expect(got).toEqual({ ...item, state: STATE, stateUnavailable: null });
  });

  it('không gửi state / file mất / file hỏng / quá 100 000 ký tự → state null kèm lý do, không lỗi', async () => {
    const e = await setup();
    expect(await e.get(e.add({ statePath: null }).id)).toMatchObject({ state: null, stateUnavailable: 'not_sent', hasState: false });
    expect(await e.get(e.add().id)).toMatchObject({ state: null, stateUnavailable: 'missing' });
    const bad = e.add();
    e.write(bad.file, '{"state": ');
    expect(await e.get(bad.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
    const noState = e.add();
    e.write(noState.file, JSON.stringify({ model: 'm', state: 42 }));
    expect(await e.get(noState.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
    const big = e.add();
    e.write(big.file, JSON.stringify({ model: 'm', state: 'x'.repeat(100_001) }));
    expect(await e.get(big.id)).toMatchObject({ state: null, stateUnavailable: 'too_large' });
    const max = e.add();
    e.write(max.file, JSON.stringify({ model: 'm', state: 'x'.repeat(100_000) }));
    expect((await e.get(max.id)).state).toHaveLength(100_000);
    const huge = e.add();
    e.write(huge.file, ' '.repeat(700_000));
    expect(await e.get(huge.id)).toMatchObject({ state: null, stateUnavailable: 'too_large' });
  });

  it('chỉ đọc đúng file engine ghi cho bản ghi: đường dẫn trong cột khác chỗ mong đợi, thư mục, thư mục session là junction → không đọc', async () => {
    const e = await setup();
    const outside = path.join(tempHome('aidev outside '), 'x.json');
    cleanups.push(() => fs.rmSync(path.dirname(outside), { recursive: true, force: true }));
    fs.writeFileSync(outside, JSON.stringify({ state: 'BÍ MẬT NGOÀI' }));
    const other = e.add();
    e.write(other.file, JSON.stringify({ state: 'của bản ghi khác' }));
    const cases = [
      e.add({ statePath: `sessions/${e.sessionId}/decisions/${other.id}.json` }), // file của bản ghi khác
      e.add({ statePath: outside }),
      e.add({ statePath: `sessions/${e.sessionId}/decisions/../../../${path.basename(outside)}` }),
      e.add({ session: null, statePath: `sessions/x/decisions/y.json` }),
    ];
    for (const c of cases) expect(await e.get(c.id), c.id).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
    const dir = e.add();
    fs.mkdirSync(dir.file, { recursive: true });
    expect(await e.get(dir.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
    // Thư mục `decisions` của session là symlink ra ngoài: file trong đó cũng không đọc.
    const s2 = await e.h.create('session khác');
    await e.h.settle();
    const linked = e.add({ session: s2.id });
    fs.mkdirSync(path.join(e.home, 'sessions', s2.id), { recursive: true });
    const real = path.dirname(outside);
    fs.copyFileSync(outside, path.join(real, `${linked.id}.json`));
    fs.symlinkSync(real, path.join(e.home, 'sessions', s2.id, 'decisions'), 'junction');
    expect(await e.get(linked.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
  });

  // Symlink tới file cần quyền riêng trên Windows; junction (thư mục) ở ca trên chạy được mọi nơi.
  it.skipIf(process.platform === 'win32')('file state là symlink ra ngoài → không đọc', async () => {
    const e = await setup();
    const outside = path.join(tempHome('aidev outside '), 'x.json');
    cleanups.push(() => fs.rmSync(path.dirname(outside), { recursive: true, force: true }));
    fs.writeFileSync(outside, JSON.stringify({ state: 'BÍ MẬT NGOÀI' }));
    const link = e.add();
    fs.mkdirSync(path.dirname(link.file), { recursive: true });
    fs.symlinkSync(outside, link.file);
    expect(await e.get(link.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
  });

  it('file state có liên kết cứng khác (trỏ tới file ngoài) → không đọc', async () => {
    const e = await setup();
    const outside = path.join(tempHome('aidev outside '), 'x.json');
    cleanups.push(() => fs.rmSync(path.dirname(outside), { recursive: true, force: true }));
    fs.writeFileSync(outside, JSON.stringify({ state: 'NGOÀI' }));
    const link = e.add();
    fs.mkdirSync(path.dirname(link.file), { recursive: true });
    fs.linkSync(outside, link.file);
    expect(await e.get(link.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
  });

  it.skipIf(process.platform === 'win32')('file state là FIFO → không đọc và không treo', async () => {
    const e = await setup();
    const fifo = e.add();
    fs.mkdirSync(path.dirname(fifo.file), { recursive: true });
    execFileSync('mkfifo', [fifo.file]);
    expect(await e.get(fifo.id)).toMatchObject({ state: null, stateUnavailable: 'unreadable' });
  });

  it('không có bản ghi → not_found; id không hợp lệ → invalid_input (schema)', async () => {
    const e = await setup();
    await expect(e.get('01JF0000000000000000000999')).rejects.toMatchObject({ error: { code: 'not_found', reason: 'decision_not_found' } });
    await expect(e.get('../x')).rejects.toThrow();
  });
});
