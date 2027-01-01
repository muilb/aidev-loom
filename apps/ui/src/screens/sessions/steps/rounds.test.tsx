// @vitest-environment jsdom
// T-03-41: công tắc "Theo vòng" (F03 R12) trên engine giả.
import type { Id, SessionIteration, StepView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeDiffFile, fakeGit, registerFakeDiff } from '../fake/diff.ts';
import { fakeEvent } from '../fake/events.ts';
import { fakeFeedback, fakeIteration, fakeThreeIterations, registerFakeIterations } from '../fake/iterations.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running', git: fakeGit() });
const STEPS: StepView[] = [
  fakeStep('plan', { run: 1, state: 'passed', attempts: 1 }),
  fakeStep('code', { run: 2, state: 'running', attempts: 3, loop: { count: 2, max: 3 } }),
  fakeStep('test', { run: 3, uses: 'check', state: 'passed', attempts: 2 }),
  fakeStep('docs', { run: 4, state: 'skipped', attempts: 1 }),
  fakeStep('review', { run: 5, uses: 'review', state: 'passed', attempts: 2 }),
  fakeStep('approve', { run: 6, uses: 'approval', state: 'failed', attempts: 1 }),
];

function setup(rounds: SessionIteration[] = fakeThreeIterations(), steps = STEPS, session = S) {
  const engine = createFakeEngine();
  const store = new Map<Id, SessionIteration[]>([[S.id, rounds]]);
  engine.handle('session.get', () => session);
  registerFakeSteps(engine, new Map([[S.id, steps]]));
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeIterations(engine, store);
  registerFakeDiff(engine, new Map([[S.id, { files: [fakeDiffFile('src/a.ts')], hunks: { 'src/a.ts': { hunks: '@@ -1 +1 @@\n-cũ\n+mới\n' } } }]]));
  renderWithEngine(<SessionView sessionId={S.id} />, { engine, lng: 'vi' });
  return { engine, store, user: userEvent.setup(), asked: () => engine.calls.filter((c) => c.name === 'session.iterations').length };
}
const toggle = () => screen.findByRole('switch', { name: 'Theo vòng' });
const head = async (n: number) => (await screen.findByText(`Vòng ${n}`)).closest('button') as HTMLButtonElement;

it('AC-03-10: bật "Theo vòng" → khối mới nhất trước, đúng lý do, kết quả; vòng chưa tới bước kiểm ghi "chưa kiểm lại"; ↺ 2/3 còn ở vòng mới nhất', async () => {
  const { user } = setup();
  const sw = await toggle();
  expect(sw).toHaveProperty('checked', false);
  await user.click(sw);
  const list = await screen.findByRole('list', { name: 'Các vòng, mới nhất trước' });
  const text = within(list).getAllByText(/^Vòng \d$/).map((x) => x.closest('button')).map((b) => b?.textContent);
  expect(text).toHaveLength(3);
  expect(text[0]).toContain('Vòng 3vì bạn yêu cầu sửa▶đang chạy: code↺ 2/3vòng 2/3·chưa chạy: test·chưa chạy: review·chưa chạy: approve1 còn mở · chưa kiểm lại');
  expect(text[1]).toMatch(/Vòng 2vì review trượt.*✕trượt: approve1 mới · 2 đã xử lý · 1 còn mở$/);
  expect(text[2]).toMatch(/Vòng 1chạy lần đầu.*2 mới · 2 còn mở$/);
  expect(list.textContent?.match(/↺/g)).toHaveLength(1);
  expect(screen.getByText('Ghi chú của bạn: đổi câu báo lỗi cho dễ hiểu hơn.')).toBeTruthy();
  // Mỗi lúc mở một vòng; mức độ dùng chữ của tab Kiểm tra.
  await user.click(await head(2));
  expect(screen.queryByText(/Ghi chú của bạn/)).toBeNull();
  const given = screen.getByText('Đã đưa cho agent 2 vấn đề').nextElementSibling;
  expect(given?.textContent).toBe('lớn src/validate/email.ts:12 Email thiếu tên miền cấp cao vẫn được nhận. (hiện giờ: đã xử lý)nhỏ test/email.test.ts Chưa có test cho email có dấu cách ở cuối. (hiện giờ: đã xử lý)');
  await user.click(await toggle());
  expect(screen.getByRole('navigation', { name: 'Dải bước' }).querySelector('[data-step="code"]')).not.toBeNull();
});

it('đang lọc theo bước mà bật "Theo vòng" → bỏ bộ lọc', async () => {
  const { user } = setup();
  await toggle();
  await user.click(screen.getByTitle(/Lọc theo bước plan/));
  await screen.findByText('Đang lọc theo bước plan.');
  await user.click(await toggle());
  await waitFor(() => expect(screen.queryByText(/Đang lọc theo bước/)).toBeNull());
  await user.click(await toggle());
  expect(screen.queryByText(/Đang lọc theo bước/)).toBeNull();
});

it('AC-03-10: "Diff vòng này" → tab Thay đổi chỉ với commit của vòng đó, cả danh sách và nội dung file; có nút về mọi thay đổi', async () => {
  const { user, engine } = setup();
  await user.click(await toggle());
  await user.click(await head(2));
  await user.click(screen.getByRole('button', { name: 'Diff vòng này' }));
  await screen.findByText('Đang xem thay đổi của vòng 2.');
  await user.click(await screen.findByRole('button', { name: /src\/a\.ts/ }));
  await screen.findByText(/mới/, { selector: '.cg-line' });
  const range = { from: '2'.repeat(40), to: '3'.repeat(40) };
  const asked = engine.calls.filter((c) => c.name === 'session.diff').map((c) => c.input);
  expect(asked).toContainEqual({ sessionId: S.id, ...range });
  expect(asked).toContainEqual({ sessionId: S.id, file: 'src/a.ts', ...range });
  await user.click(screen.getByRole('button', { name: 'Xem mọi thay đổi' }));
  expect(screen.queryByText(/Đang xem thay đổi của vòng/)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Thay đổi/ }));
  expect(screen.getByRole('list', { name: 'File thay đổi so với base' })).toBeTruthy();
});

it('nhiều vấn đề → hiện năm dòng đầu, phần còn lại sau nút; nhiều vòng → tải thêm vòng cũ', async () => {
  const many = Array.from({ length: 8 }, (_, i) => fakeFeedback(i + 1, `vấn đề ${i + 1}`));
  const rounds = Array.from({ length: 12 }, (_, i) => fakeIteration(12 - i, ['code:passed'], i === 0 ? { feedback: many } : {}));
  const { user } = setup(rounds);
  await user.click(await toggle());
  await head(12);
  expect(screen.getAllByText(/vấn đề \d/, { selector: '.rd-body li' })).toHaveLength(5);
  await user.click(screen.getByRole('button', { name: 'Xem thêm 3 vấn đề' }));
  expect(screen.getAllByText(/vấn đề \d/, { selector: '.rd-body li' })).toHaveLength(8);
  expect(document.activeElement?.textContent).toContain('vấn đề 6');
  expect(screen.queryByText('Vòng 1')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
  await head(1);
  expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  expect(document.activeElement).toBe(await head(2));
});

it('một vòng → không có công tắc; chưa bước nào chạy lại → không hỏi engine; có vòng mới → tự đọc lại', async () => {
  const once = setup([fakeIteration(1, ['code:running'])], STEPS.map((s) => ({ ...s, attempts: 1 })));
  await screen.findByRole('navigation', { name: 'Dải bước' });
  expect(once.asked()).toBe(0);
  cleanup();
  const s = setup([fakeIteration(1, ['code:running'])]);
  await waitFor(() => expect(s.asked()).toBe(1));
  expect(screen.queryByRole('switch')).toBeNull();
  s.store.set(S.id, fakeThreeIterations());
  act(() => s.engine.emit(`session:${S.id}`, [{ type: 'event', event: fakeEvent(S.id, 9, 'loop_iteration', 'system', {}) }]));
  await toggle();
});

it('vấn đề đóng rồi bị mở lại → vòng đó ghi "mở lại"', async () => {
  const [now, ...old] = fakeThreeIterations();
  const { user } = setup([{ ...(now as SessionIteration), checked: true, findings: { found: 0, resolved: 0, reopened: 1, open: 2, dismissed: 0 } }, ...old]);
  await user.click(await toggle());
  expect((await head(3)).textContent).toMatch(/1 mở lại · 2 còn mở$/);
});

it('đang xem riêng một vòng mà đổi tab → quay lại thì là mọi thay đổi', async () => {
  const { user } = setup();
  await user.click(await toggle());
  await user.click(await head(2));
  await user.click(screen.getByRole('button', { name: 'Diff vòng này' }));
  await screen.findByText('Đang xem thay đổi của vòng 2.');
  await user.click(screen.getByRole('tab', { name: 'Sự kiện' }));
  await user.click(screen.getByRole('tab', { name: /Thay đổi/ }));
  expect(screen.queryByText(/Đang xem thay đổi của vòng/)).toBeNull();
  expect(await screen.findByRole('list', { name: 'File thay đổi so với base' })).toBeTruthy();
});

it('đang xem diff của vòng còn chạy mà có commit mới → diff tự đổi tới commit mới, file đang mở vẫn mở', async () => {
  const [now, ...old] = fakeThreeIterations();
  const at = (to: string): SessionIteration[] => [{ ...(now as SessionIteration), commits: { from: '3'.repeat(40), to: to.repeat(40) } }, ...old];
  const { user, engine, store } = setup(at('4'));
  await user.click(await toggle());
  await user.click(await screen.findByRole('button', { name: 'Diff vòng này' }));
  await screen.findByText('Đang xem thay đổi của vòng 3.');
  await user.click(await screen.findByRole('button', { name: /src\/a\.ts/ }));
  store.set(S.id, at('5'));
  act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: fakeEvent(S.id, 9, 'step_finished', 'system', {}) }]));
  const range = { from: '3'.repeat(40), to: '5'.repeat(40) };
  await waitFor(() => expect(engine.calls.filter((c) => c.name === 'session.diff').map((c) => c.input)).toContainEqual({ sessionId: S.id, file: 'src/a.ts', ...range }));
  expect(screen.getByText('Đang xem thay đổi của vòng 3.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /src\/a\.ts/ }).getAttribute('aria-expanded')).toBe('true');
});

it('AC-03-10: chưa kiểm xong mà đã biết vấn đề → vẫn hiện số, kèm "chưa kiểm lại"; kiểm xong và không có gì mới ghi "không có vấn đề"', async () => {
  const [now, second, first] = fakeThreeIterations() as [SessionIteration, SessionIteration, SessionIteration];
  const none = { found: 0, resolved: 0, reopened: 0, open: 0, dismissed: 0 };
  const { user } = setup([{ ...now, checked: false, findings: { ...none, found: 3, open: 3 } }, { ...second, checked: false, findings: none }, { ...first, checked: true, findings: none }]);
  await user.click(await toggle());
  const results = (await screen.findByRole('list', { name: 'Các vòng, mới nhất trước' })).querySelectorAll('.rd-result');
  expect([...results].map((x) => x.textContent)).toEqual(['3 mới · 3 còn mở · chưa kiểm lại', 'chưa kiểm lại', 'không có vấn đề']);
});

it('bỏ qua một vấn đề → số của vòng đọc lại', async () => {
  const [now, second, first] = fakeThreeIterations() as [SessionIteration, SessionIteration, SessionIteration];
  const at = (open: number, dismissed: number): SessionIteration[] => [{ ...now, checked: true, findings: { found: 0, resolved: 0, reopened: 0, open, dismissed } }, second, first];
  const { user, engine, store } = setup(at(2, 0));
  await user.click(await toggle());
  expect((await head(3)).textContent).toMatch(/2 còn mở$/);
  store.set(S.id, at(1, 1));
  act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: fakeEvent(S.id, 9, 'finding_dismissed', 'user', {}) }]));
  await waitFor(async () => expect((await head(3)).textContent).toMatch(/1 còn mở · 1 bỏ qua$/));
});

it('session đã kết thúc → vòng mới nhất không thêm bước "chưa chạy"', async () => {
  const { user } = setup(fakeThreeIterations(), STEPS, { ...S, state: 'cancelled' });
  await user.click(await toggle());
  expect((await head(3)).textContent).not.toContain('chưa chạy');
});
