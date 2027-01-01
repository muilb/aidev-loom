// T-02-17: `workflow.suggest` nối vào engine thật (git thật, DB trên đĩa, cài đặt và ràng buộc nhóm thật). Mạng luôn bị thay bằng mock:
// `net.calls()` là số request rời máy. Từng luật: `services/workflow-suggest/test/suggest.test.ts`.
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput } from '@aidev/contracts';
import { createNetworkMock, type NetworkAnswer, type NetworkRequest } from '@aidev/decision-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boot, DIR, flow, FIX } from './project-engine.ts';

const TIMEOUT = 120_000;
const KEY = ['khoa', 'gia', 'Zq8'.repeat(9)].join('.');
const REQUEST = 'Thêm validate email cho form đăng ký';
type Out = ApiOutput<'workflow.suggest'>;
type Criteria = Record<string, string | null>;

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((f) => f());
  vi.unstubAllEnvs();
});

const criteriaOf = (r: NetworkRequest | undefined): Criteria => (JSON.parse(r?.body ?? '{}') as { questions: { route: { criteria: Criteria } } }).questions.route.criteria;
const reply = (choice: string) => (r: NetworkRequest): NetworkAnswer => {
  const labels = Object.keys(criteriaOf(r));
  const probabilities = Object.fromEntries(labels.map((l) => [l, l === choice ? 0.91 : 0.09 / (labels.length - 1)]));
  return { status: 200, body: { model: 'jev-1.14.0', answers: { route: { type: 'choice', choice, confidence: 0.9, probabilities } }, usage: { input_tokens: 300, output_tokens: 61 } } };
};

async function start(files: Record<string, string> = FIX, o: { key?: string; route?: (r: NetworkRequest) => NetworkAnswer; on?: false } = {}) {
  const net = createNetworkMock({ route: o.route ?? reply('demo') });
  cleanups.push(net.install());
  vi.stubEnv('TYPESAFE_API_KEY', o.key ?? KEY);
  vi.stubEnv('AIMLAPI_API_KEY', '');
  const e = await boot(files);
  const set = (settings: object) => e.ok('command', 'project.update', { projectId: e.projectId, settings });
  if (o.on !== false) await set({ decisions: { mode: 'on', shadow: false }, suggestWorkflow: true });
  const ask = (over: object = {}) => e.ok<Out>('command', 'workflow.suggest', { projectId: e.projectId, workflowId: 'xem', request: REQUEST, ...over });
  const db = () => e.engine().services.db;
  const rows = () => db().prepare('SELECT * FROM decisions ORDER BY id').all<Record<string, unknown>>();
  /** Ghi thẳng cài đặt đã lưu, như từ bản app trước hay trước khi nhóm cấm. */
  const stored = (settings: object) => {
    const row = db().prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(e.projectId);
    const meta = JSON.parse(row?.s ?? '{}') as { settings: object };
    db().prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify({ ...meta, settings: { ...meta.settings, ...settings } }), e.projectId);
  };
  return { ...e, net, set, ask, rows, stored, db };
}
/** Mọi byte trong thư mục dữ liệu (DB, WAL, log, file state). */
const dirText = (dir: string): string =>
  fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name)).toString('utf8')).join('\n');

describe('workflow.suggest trên engine (T-02-17)', () => {
  it('AC-02-21, INV-12, INV-16: một request, một bản ghi, một event; yêu cầu và khoá không nằm trong file nào của app; chi tiết quyết định ghi đã gửi nhưng không lưu', async () => {
    const e = await start();
    expect(await e.ask()).toEqual({ suggestion: { workflowId: 'demo', probability: 0.91 }, sent: true });
    expect(e.net.calls()).toBe(1);
    expect(e.net.requests[0]?.body).toContain('validate email');
    expect(e.net.requests[0]?.body).not.toMatch(/dự án|01J/);
    const [row] = e.rows();
    expect(row).toMatchObject({ point: 'workflow.route', session_id: null, step_run_id: null, state_path: null, label: 'demo', source: 'jev', profile: 'typesafe', input_tokens: 300 });
    expect(e.db().prepare("SELECT session_id AS s FROM events WHERE type = 'decision_made'").all()).toEqual([{ s: null }]);
    expect(await e.ok('query', 'decisions.get', { id: row?.['id'] })).toMatchObject({ state: null, stateUnavailable: 'not_kept' });
    expect(e.errors).toEqual([]);
    e.engine().close();
    const text = dirText(e.home);
    expect(text).toContain('workflow.route');
    expect(text).not.toContain('validate email');
    expect(text).not.toContain(KEY);
  }, TIMEOUT);

  it('AC-02-21: Jev trả lỗi có chép lại yêu cầu → bản ghi chỉ có mã, không chữ nào của yêu cầu trên đĩa', async () => {
    const e = await start(FIX, { route: () => ({ status: 400, headers: { 'x-request-id': 'r1' }, body: { detail: { message: `bad: ${REQUEST}` } } }) });
    expect(await e.ask()).toEqual({ suggestion: null, sent: true });
    expect(e.rows()).toMatchObject([{ cause: 'error', error_code: 'invalid', error_status: 400, error_request_id: 'r1' }]);
    e.engine().close();
    expect(dirText(e.home) + e.errors.join()).not.toContain('validate email');
  }, TIMEOUT);

  it('AC-02-19, INV-21: workflow của repo chưa tin cậy, và workflow không nhận yêu cầu, không nằm trong câu hỏi; tin cậy rồi thì có', async () => {
    const khong = flow('khong', 'Không nhận').replace('steps:', 'input: { request: none }\nsteps:');
    const e = await start({ ...FIX, [`${DIR}khong.yaml`]: khong });
    await e.ask();
    expect(Object.keys(criteriaOf(e.net.requests[0])).sort()).toEqual(['chat', 'demo', 'other', 'xem']);
    await e.trust('fix');
    await e.trust('khong');
    await e.ask();
    expect(Object.keys(criteriaOf(e.net.requests[1])).sort()).toEqual(['chat', 'demo', 'fix', 'other', 'xem']);
  }, TIMEOUT);

  it('AC-02-16, INV-17: tắt Jev, tắt gợi ý, chỉ ghi lại, đang chọn chat → không request nào; bật lại thì hỏi ngay', async () => {
    const e = await start(FIX, { on: false });
    expect(await e.ask()).toMatchObject({ skipped: 'disabled' });
    await e.set({ decisions: { mode: 'on', shadow: false } });
    expect(await e.ask()).toMatchObject({ skipped: 'disabled' });
    await e.set({ suggestWorkflow: true, decisions: { mode: 'on', shadow: true } });
    expect(await e.ask()).toMatchObject({ skipped: 'shadow' });
    await e.set({ decisions: { mode: 'on', shadow: false } });
    expect(await e.ask({ workflowId: 'chat' })).toMatchObject({ skipped: 'chat' });
    expect([e.net.calls(), e.rows().length]).toEqual([0, 0]);
    expect(await e.ask()).toMatchObject({ sent: true });
  }, TIMEOUT);

  it('AC-02-16: nhóm cấm Jev, kể cả khi cài đặt đã lưu vẫn bật → không request nào; máy chưa có khoá cũng vậy', async () => {
    const e = await start({ ...FIX, '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n' }, { on: false });
    e.stored({ decisions: { mode: 'on', shadow: false }, suggestWorkflow: true });
    expect(await e.ask()).toEqual({ suggestion: null, sent: false, skipped: 'disabled' });
    const k = await start(FIX, { key: '' });
    expect(await k.ask()).toEqual({ suggestion: null, sent: false, skipped: 'no_key' });
    expect([e.net.calls(), k.net.calls()]).toEqual([0, 0]);
  }, TIMEOUT);

  it('AC-02-24: cài đặt bản trước có `workflowSuggest: true` → vẫn tắt, không cảnh báo; bật khoá mới thì hỏi được', async () => {
    const e = await start(FIX, { on: false });
    e.stored({ decisions: { mode: 'on', shadow: false }, workflowSuggest: true });
    e.restart();
    expect(await e.ask()).toEqual({ suggestion: null, sent: false, skipped: 'disabled' });
    expect(e.errors).toEqual([]);
    await e.set({ suggestWorkflow: true });
    expect(await e.ask()).toMatchObject({ sent: true });
    expect(e.net.calls()).toBe(1);
  }, TIMEOUT);
});
