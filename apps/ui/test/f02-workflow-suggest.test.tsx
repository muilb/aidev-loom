// @vitest-environment jsdom
// T-02-18: gợi ý workflow bằng Jev ở hộp Session mới (F02 R10, R10b–R10e), trên engine giả. Engine thật: T-02-17.
import { WORKFLOW_SUGGEST_LIMITS, type AppSettings, type DecisionsStatus, type ProjectSettingsV2, type WorkflowSuggestOutput, type WorkflowSuggestSkip } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, createFakeNewSession, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialogProvider, useNewSessionDialog, type OpenNewSessionOptions } from '../src/dialogs/new-session/index.ts';
import { SUGGEST_DELAY_MS } from '../src/dialogs/new-session/suggest.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import { fakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

const FIX = { ...FAKE_IMPLEMENT_WORKFLOW, id: 'fix', title: 'Sửa lỗi' };
const TEXT = 'Thêm validate email cho form đăng ký';
const HIT: WorkflowSuggestOutput = { suggestion: { workflowId: 'implement', probability: 0.91 }, sent: true };
const ON = { decisions: { mode: 'on', shadow: false }, suggestWorkflow: true } as const;
const web = FAKE_PROJECT_IDS.webShop;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Reply = WorkflowSuggestOutput | Promise<WorkflowSuggestOutput>;
interface Setup {
  settings?: Partial<ProjectSettingsV2>;
  reply?: (n: number) => Reply;
  open?: OpenNewSessionOptions;
  ns?: FakeNewSessionOptions;
  /** Trạng thái khoá Jev lúc mở hộp; lời hứa thì chờ. */
  key?: () => DecisionsStatus['key'] | Promise<DecisionsStatus['key']>;
  /** Nhóm cấm Jev theo `project.config`; ném = đọc lỗi. */
  denied?: () => boolean;
  /** Xem trước: mặc định như engine giả. */
  preview?: () => unknown;
}
const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function setup({ settings = ON, reply = () => HIT, open = {}, ns = {}, key = () => 'ok', denied = () => false, preview }: Setup = {}) {
  const items = defaultFakeProjects().map((p) => ({ ...p, settings: { ...p.settings, ...settings } }));
  const projects = createFakeProjects(items);
  const fake = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, FIX], ...ns });
  const jev = createFakeJev(() => ({}) as AppSettings).handlers['decisions.status'];
  const engine = createFakeEngine({ handlers: { ...createFakeSettings().handlers, ...projects.handlers, ...fake.handlers } });
  engine.handle('decisions.status', async () => ({ ...jev(), key: await key() }));
  engine.handle('project.config', () => fakeProjectConfig({ team: { restrict: denied() ? { decisions: 'deny' } : {} } }));
  if (preview) engine.handle('workflow.preview', preview as never);
  let n = 0;
  engine.handle('workflow.suggest', (() => reply((n += 1))) as never);
  const opts = { projectId: web, workflowId: 'fix', ...open };
  function Opener() {
    const d = useNewSessionDialog();
    return <><button type="button" onClick={() => d.open(opts)}>mở</button><button type="button" onClick={d.close}>đóng</button></>;
  }
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <NewSessionDialogProvider><Opener /></NewSessionDialogProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const press = async (name: string) => (fireEvent.click(screen.getByText(name)), await flush(50));
  await press('mở');
  const inputs = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, unknown>);
  return { engine, created: fake.created, asks: () => inputs('workflow.suggest'), updates: () => inputs('project.update'), press };
}

const type = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: /Yêu cầu/ }), { target: { value: text } });
const typeAndWait = async (text: string) => (type(text), await flush(SUGGEST_DELAY_MS + 20));
const chip = () => screen.queryByRole('button', { name: /^Gợi ý:/ });
const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });
const line = (re: RegExp) => screen.queryByText(re);

it('AC-02-10: chip chỉ để hiện — workflow đang chọn không đổi, không session nào được tạo; bấm chip mới đổi', async () => {
  const env = await setup();
  await typeAndWait(TEXT);
  expect(chip()?.textContent).toBe('Gợi ý: Thực hiện một thay đổi (0.91)');
  await flush(60_000);
  expect(radio(/^Sửa lỗi/).checked).toBe(true);
  expect(env.created).toEqual([]);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Sửa' } });
  fireEvent.click(chip() as HTMLElement);
  await flush(50);
  expect(radio(/^Thực hiện/).checked).toBe(true);
  expect(document.activeElement).toBe(radio(/^Thực hiện/));
  expect(chip()).toBeNull();
  expect(env.created).toEqual([]);
  expect(env.asks()).toHaveLength(1);
});

it('AC-02-10: Jev không chắc → không hiện chip; gợi ý đúng workflow đang chọn → cũng không', async () => {
  await setup({ reply: () => ({ suggestion: null, sent: true }) });
  await typeAndWait(TEXT);
  expect(chip()).toBeNull();
  expect(line(/Đã gửi 1\/5 lần/)).toBeTruthy();
  cleanup();
  await setup({ open: { workflowId: 'implement' } });
  await typeAndWait(TEXT);
  expect(chip()).toBeNull();
});

it('AC-02-17: đang chọn Chat → không hỏi, dòng báo nói rõ; đổi sang workflow khác → sau 800 ms có đúng một lần hỏi', async () => {
  const env = await setup({ open: { workflowId: 'chat' } });
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
  expect(line(/Đang chọn Chat: không gửi gì tới Jev. Chọn workflow khác/)).toBeTruthy();
  fireEvent.click(radio(/^Sửa lỗi/));
  await flush(SUGGEST_DELAY_MS - 100);
  expect(env.asks()).toEqual([]);
  await flush(200);
  expect(env.asks()).toEqual([{ projectId: web, workflowId: 'fix', request: TEXT, dialog: expect.any(String) }]);
  expect(line(/gửi ô Yêu cầu cùng id, tên, mô tả các workflow đã tin cậy tới Jev \(api\.typesafe\.ai\).*Đã gửi 1\/5 lần\./)).toBeTruthy();
});

it('AC-02-18: gõ liên tục rồi dừng → một lần; nội dung cũ không hỏi lại; lần thứ 6 không gửi; mở lại hộp thì gửi được', async () => {
  const env = await setup();
  for (let i = 1; i <= 20; i++) {
    type(TEXT.slice(0, 10 + i));
    await flush(100);
  }
  expect(env.asks()).toEqual([]);
  await flush(SUGGEST_DELAY_MS);
  expect(env.asks()).toHaveLength(1);
  const first = TEXT.slice(0, 30);
  await typeAndWait(`${TEXT} 2`);
  await typeAndWait(`  ${first} `);
  expect(env.asks()).toHaveLength(2);
  expect(chip()).toBeTruthy();
  for (const i of [3, 4, 5, 6, 7]) await typeAndWait(`${TEXT} ${i}`);
  expect(env.asks()).toHaveLength(WORKFLOW_SUGGEST_LIMITS.perDialog);
  expect(line(/Đã gửi 5\/5 lần, không gửi thêm cho tới khi mở lại hộp này/)).toBeTruthy();
  const before = env.asks()[0]?.['dialog'];
  await env.press('đóng');
  await env.press('mở');
  await typeAndWait(`${TEXT} 8`);
  expect(env.asks()).toHaveLength(6);
  expect(env.asks()[5]?.['dialog']).not.toBe(before);
});

it('AC-02-18: đủ trần trong ngày → nói rõ và thôi hỏi; lần không gửi không tính vào 5 lần', async () => {
  const env = await setup({ reply: () => ({ suggestion: null, sent: false, skipped: 'day_limit' }) });
  await typeAndWait(TEXT);
  expect(line(new RegExp(`Hôm nay đã hỏi Jev đủ ${WORKFLOW_SUGGEST_LIMITS.perDay} lần`))).toBeTruthy();
  await typeAndWait(`${TEXT} nữa`);
  expect(env.asks()).toHaveLength(1);
});

it('R10c: lần engine không gửi thì không tính vào 5 lần', async () => {
  const env = await setup({ reply: () => ({ suggestion: null, sent: false }) });
  for (let i = 1; i <= 6; i++) await typeAndWait(`${TEXT} ${i}`);
  expect(env.asks()).toHaveLength(6);
  expect(line(/Đã gửi 0\/5 lần/)).toBeTruthy();
});

it.each([
  ['no_key', /Máy này chưa có khoá Jev nên không gửi gì/],
  ['too_few', /dưới 2 workflow để gợi ý, nên không gửi gì/],
  ['too_many', /hơn 50 workflow, quá nhiều để gợi ý, nên không gửi gì/],
  ['disabled', /Gợi ý đang tắt ở project hoặc do nhóm, nên không gửi gì/],
  ['shadow', /Jev đang chỉ ghi lại nên không gợi ý, không gửi gì/],
] as [WorkflowSuggestSkip, RegExp][])('R10e: engine không gửi vì %s → dòng báo nói đúng lý do, không nói "app gửi"; gửi được thì trở lại câu thường', async (skipped, text) => {
  const env = await setup({ reply: (n) => (n === 1 ? { suggestion: null, sent: false, skipped } : HIT) });
  await typeAndWait(TEXT);
  expect(line(text)).toBeTruthy();
  expect(line(/app gửi ô Yêu cầu|Đã gửi/)).toBeNull();
  fireEvent.click(radio(/^Chat/));
  expect(line(text)).toBeTruthy();
  expect(line(/Chọn workflow khác để được gợi ý/)).toBeNull();
  fireEvent.click(radio(/^Sửa lỗi/));
  await typeAndWait(`${TEXT} nữa`);
  expect(env.asks()).toHaveLength(2);
  expect(line(text)).toBeNull();
  expect(line(/app gửi ô Yêu cầu.*Đã gửi 1\/5 lần/)).toBeTruthy();
});

it('R10e: lý do không gửi của project này không hiện ở project khác, và hết khi cài đặt đổi', async () => {
  const env = await setup({ reply: () => ({ suggestion: null, sent: false, skipped: 'disabled' }) });
  await typeAndWait(TEXT);
  const project = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
  const other = [...project.options].find((o) => o.value !== '' && o.value !== web)?.value ?? '';
  fireEvent.change(project, { target: { value: other } });
  await flush(50);
  expect(line(/Gợi ý đang tắt ở project/)).toBeNull();
  fireEvent.change(project, { target: { value: web } });
  await flush(50);
  expect(line(/Gợi ý đang tắt ở project/)).toBeTruthy();
  await env.engine.call('project.update', { projectId: web, settings: { suggestWorkflow: false } });
  await typeAndWait(`${TEXT} 2`);
  expect(line(/gợi ý|tới Jev/i)).toBeNull();
});

const NO_KEY = /Máy này chưa có khoá Jev nên không gửi gì/;
const DENIED = /Nhóm không cho project này dùng Jev, nên không gửi gì tới Jev/;
const PROMISE = /app gửi ô Yêu cầu|Đã gửi|Chọn workflow khác để được gợi ý/;

it.each(['fix', 'chat'])('R10e: máy chưa có khoá → vừa mở hộp đã nói, không hứa sẽ gửi, không hỏi (đang chọn %s)', async (workflowId) => {
  const env = await setup({ key: () => 'missing', open: { workflowId } });
  expect(line(NO_KEY)).toBeTruthy();
  expect(line(PROMISE)).toBeNull();
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
  expect(line(NO_KEY)).toBeTruthy();
});

it('R10e: chưa biết có khoá hay không thì chưa hứa và chưa gửi; biết rồi mới hiện câu đúng', async () => {
  let known: (k: DecisionsStatus['key']) => void = () => undefined;
  const env = await setup({ key: () => new Promise((r) => (known = r)) });
  await typeAndWait(TEXT);
  expect(line(/tới Jev/)).toBeNull();
  expect(env.asks()).toEqual([]);
  known('ok');
  await flush(50);
  expect(line(PROMISE)).toBeTruthy();
  await flush(SUGGEST_DELAY_MS);
  expect(env.asks()).toHaveLength(1);
});

it('R10e: vừa đặt khoá → mở lại hộp là hỏi được', async () => {
  let key: DecisionsStatus['key'] = 'missing';
  const env = await setup({ key: () => key });
  expect(line(NO_KEY)).toBeTruthy();
  key = 'ok';
  await env.press('đóng');
  await env.press('mở');
  expect(line(NO_KEY)).toBeNull();
  await typeAndWait(TEXT);
  expect(env.asks()).toHaveLength(1);
});

it('R10e: không đọc được trạng thái khoá → vẫn hỏi, engine tự kiểm', async () => {
  const env = await setup({ key: () => Promise.reject(new Error('x')) });
  await typeAndWait(TEXT);
  expect(env.asks()).toHaveLength(1);
});

it.each([
  ['Xem trước báo', { ns: { teamRestrictions: { decisions: 'deny' } } }],
  ['Xem trước chưa tải xong', { denied: () => true, preview: () => new Promise(() => undefined) }],
  ['Xem trước lỗi', { denied: () => true, preview: () => Promise.reject(new Error('x')) }],
] as [string, Setup][])('R10b, R10e: nhóm cấm Jev, %s → nói đúng lý do, không hứa, không hỏi', async (_n, over) => {
  const env = await setup(over);
  await flush(1_000);
  expect(line(DENIED)).toBeTruthy();
  expect(line(PROMISE)).toBeNull();
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
});

it('R10e: Xem trước và cấu hình nhóm đều đọc lỗi → vẫn hỏi, engine trả lý do', async () => {
  const fail = () => {
    throw new Error('x');
  };
  await setup({ denied: fail, preview: fail, reply: () => ({ suggestion: null, sent: false, skipped: 'disabled' }) });
  await typeAndWait(TEXT);
  expect(line(/Gợi ý đang tắt ở project hoặc do nhóm/)).toBeTruthy();
});

it('R10b: bắt đầu từ một PR → không hỏi và không có dòng báo', async () => {
  const env = await setup();
  fireEvent.click(screen.getByRole('radio', { name: /PR/ }));
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
  expect(line(/tới Jev/)).toBeNull();
});

it('AC-02-18: lời gọi đang chờ vẫn tính vào trần 5 lần', async () => {
  const env = await setup({ reply: () => new Promise(() => undefined) });
  for (let i = 1; i <= 7; i++) await typeAndWait(`${TEXT} ${i}`);
  expect(env.asks()).toHaveLength(5);
});

it('AC-02-20: tắt khi đang chờ Jev → không hiện chip, gõ tiếp không hỏi; chỉ tắt gợi ý, không tắt Jev', async () => {
  let answer: (o: WorkflowSuggestOutput) => void = () => undefined;
  const env = await setup({ reply: () => new Promise((r) => (answer = r)) });
  await typeAndWait(TEXT);
  fireEvent.click(screen.getByRole('button', { name: 'Tắt gợi ý' }));
  await flush(50);
  answer(HIT);
  await flush(50);
  expect(chip()).toBeNull();
  expect(env.updates()).toEqual([{ projectId: web, settings: { suggestWorkflow: false } }]);
  expect(line(/Đã tắt gợi ý cho project này. Bật lại ở Projects › Agent › Jev/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tắt gợi ý' })).toBeNull();
  await typeAndWait(`${TEXT} nữa`);
  expect(env.asks()).toHaveLength(1);
});

it('R10e: không lưu được lựa chọn tắt → nói rõ, vẫn không gửi thêm, bấm lại được', async () => {
  const env = await setup();
  env.engine.handle('project.update', () => {
    throw new Error('x');
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tắt gợi ý' }));
  await flush(50);
  expect(line(/Chưa lưu được lựa chọn tắt gợi ý \(mã internal\)/)).toBeTruthy();
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Tắt gợi ý' }));
  await flush(50);
  expect(env.updates()).toHaveLength(2);
});

it('AC-02-22: sửa yêu cầu trong lúc chờ → câu trả lời của nội dung cũ không hiện', async () => {
  const answers: ((o: WorkflowSuggestOutput) => void)[] = [];
  await setup({ reply: () => new Promise((r) => answers.push(r)) });
  await typeAndWait(TEXT);
  type(`${TEXT} khác`);
  answers[0]?.(HIT);
  await flush(50);
  expect(chip()).toBeNull();
});

it('AC-02-23: chip mất ngay khi sửa yêu cầu, đổi project, chuyển sang Chat, hay bắt đầu từ PR', async () => {
  for (const leave of [
    () => type(`${TEXT}.`),
    () => fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: '' } }),
    () => fireEvent.click(radio(/^Chat/)),
    () => fireEvent.click(screen.getByRole('radio', { name: /PR/ })),
  ]) {
    await setup();
    await typeAndWait(TEXT);
    expect(chip()).toBeTruthy();
    leave();
    expect(chip()).toBeNull();
    cleanup();
  }
});

it.each([
  ['Jev tắt', { ...ON, decisions: { mode: 'off', shadow: false } }, {}],
  ['chỉ ghi lại', { ...ON, decisions: { mode: 'on', shadow: true } }, {}],
  ['gợi ý tắt', { decisions: ON.decisions }, {}],
  ['AC-02-24: chỉ có khoá cũ', { decisions: ON.decisions, workflowSuggest: true }, {}],
] as [string, Partial<ProjectSettingsV2>, FakeNewSessionOptions][])('R10b, R10e: %s → không hỏi, hộp thoại không thêm dòng nào', async (_n, settings, ns) => {
  const env = await setup({ settings, ns });
  await typeAndWait(TEXT);
  expect(env.asks()).toEqual([]);
  expect(line(/tới Jev|gợi ý/)).toBeNull();
});

it('R10b: yêu cầu điền sẵn chưa sửa, hoặc dưới 10 ký tự → không hỏi', async () => {
  const env = await setup({ open: { request: TEXT } });
  await flush(5_000);
  await typeAndWait('a b c d e f g h i');
  expect(env.asks()).toEqual([]);
  await typeAndWait(`${TEXT} thêm`);
  expect(env.asks()).toHaveLength(1);
});
