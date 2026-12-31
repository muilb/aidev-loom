// @vitest-environment jsdom
// Dòng góp ý ở header và màn chọn góp ý trên PR (T-10-40): F03 R1e, R16; F10 R11–R15.
import { ApiFailure, apiError, PR_FEEDBACK_ERROR_REASONS, prFeedbackRequest, type PrFeedbackView } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { createI18n } from '../../i18n/i18n.ts';
import { ShellContext, type ShellApi } from '../../shell/context.tsx';
import { fakeGit } from '../sessions/fake/diff.ts';
import { fakeSession } from '../sessions/fake/sessions.ts';
import { SessionHeader } from '../sessions/header/SessionHeader.tsx';
import { renderWithEngine } from '../sessions/test-utils.tsx';
import { FAKE_PR, fakeEntry, fakePrFeedback, registerFakePrFeedback } from './fake.ts';

afterEach(cleanup);
const S = fakeSession({ git: fakeGit({ prUrl: FAKE_PR }) });
const OTHER = fakeSession({ n: 2 }).id;
const VIEW = fakePrFeedback(S.id);
const READING = VIEW.reading;
const target = (p: Partial<PrFeedbackView['target']>) => ({ target: { ...VIEW.target, ...p } });

function setup(patch: Partial<PrFeedbackView> = {}, lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  const set = registerFakePrFeedback(engine, S, patch);
  const navigate = vi.fn();
  const shell = { windowKind: 'main', windowProjectId: null, selectedProjectId: S.projectId, setExtra: vi.fn(), navigate } as unknown as ShellApi;
  renderWithEngine(<ShellContext.Provider value={shell}><SessionHeader session={S} /></ShellContext.Provider>, { engine, lng });
  const started = () => engine.calls.filter((c) => c.name === 'pr.feedback.start').map((c) => c.input);
  return { engine, set, navigate, started, user: userEvent.setup() };
}
async function open(patch: Partial<PrFeedbackView> = {}) {
  const s = setup(patch);
  await s.user.click(await screen.findByRole('button', { name: 'Xem góp ý' }));
  const dialog = await screen.findByRole('dialog', { name: 'Góp ý trên PR' });
  return { ...s, dialog, ui: within(dialog), give: () => within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Giao sửa' }) };
}
type Ui = Awaited<ReturnType<typeof open>>['ui'];
const checked = (ui: Ui) => ui.getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked);
const HEX = /^[0-9a-f]{16}$/;
const frameOf = (ui: Ui) => /<feedback-([0-9a-f]{16}) /.exec(preview(ui) ?? '')?.[1] ?? '';
const preview = (ui: Ui) => ui.getByRole('region', { name: 'Agent sẽ nhận' }).querySelector('pre')?.textContent;

describe('dòng góp ý ở header', () => {
  it('AC-03-29: 3 góp ý mới, 1 người yêu cầu sửa → đúng hai số; mở màn thì đọc lại PR một lần', async () => {
    const { engine } = setup();
    expect((await screen.findByText('3 góp ý mới')).parentElement?.textContent).toBe('3 góp ý mới1 người yêu cầu sửaXem góp ý');
    await waitFor(() => expect(engine.calls.filter((c) => c.name === 'pr.feedback.refresh')).toHaveLength(1));
  });

  it('AC-03-29: không có góp ý nào → không có dòng này; PR đã gộp → chỉ ghi như vậy', async () => {
    const { engine, set } = setup({ entries: [] });
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'pr.feedback.refresh')).toBe(true));
    expect(screen.queryByRole('button', { name: 'Xem góp ý' })).toBeNull();
    set({ entries: VIEW.entries, reading: READING && { ...READING, state: 'merged' } });
    await waitFor(() => expect(engine.subscriberCount('pr')).toBe(1));
    engine.emit('pr', [{ type: 'pr_feedback', prUrl: FAKE_PR, projectId: OTHER, sessionId: S.id }]);
    expect(await screen.findByText('PR đã gộp')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Xem góp ý' })).toBeNull();
  });

  it('AC-03-29: chỉ còn góp ý đã giao hoặc của bot → còn nút, không ghi số mới', async () => {
    setup({ entries: VIEW.entries.slice(3) });
    expect((await screen.findByRole('button', { name: 'Xem góp ý' })).parentElement?.textContent).toBe('1 người yêu cầu sửaXem góp ý');
  });

  it('AC-10-61: góp ý do AI đăng mang nhãn "AI", không chọn sẵn, không tính là mới; chọn rồi giao được', async () => {
    const { ui, user, give, started } = await open({ entries: [fakeEntry(1, { ai: true, body: 'AI: thiếu test' }), fakeEntry(2)] });
    expect(screen.getByText('1 góp ý mới')).toBeTruthy();
    expect(ui.getAllByText('AI')).toHaveLength(1);
    expect(checked(ui).slice(0, 2)).toEqual([false, true]);
    await user.click(ui.getAllByRole('checkbox')[0] as HTMLElement);
    await user.click(ui.getAllByRole('checkbox')[1] as HTMLElement);
    expect(preview(ui)).toContain('AI: thiếu test');
    await user.click(give());
    expect(started()).toMatchObject([{ items: [{ id: 'C_1' }] }]);
  });

  it('AC-03-29: góp ý bị sửa sau khi giao → tính là mới, có nhãn đã đổi, không chọn sẵn', async () => {
    const { ui } = await open({ entries: [fakeEntry(1, {}, { sessionId: S.id, changed: true })] });
    expect(screen.getByText('1 góp ý mới')).toBeTruthy();
    expect(ui.getByText('Đã giao, đã đổi từ lúc giao')).toBeTruthy();
    expect(ui.queryByText('Mới')).toBeNull();
    expect(checked(ui)).toEqual([false]);
  });

  it('R1e: session cũ của PR chỉ có link tới session đẩy gần nhất, không đọc PR', async () => {
    const { engine, navigate, user } = setup({ latestSessionId: OTHER });
    await user.click(await screen.findByRole('button', { name: 'Mở session đó' }));
    expect(navigate).toHaveBeenCalledWith('sessions', OTHER);
    expect(engine.calls.some((c) => c.name === 'pr.feedback.refresh')).toBe(false);
  });

  it('tiếng Nhật', async () => {
    setup({}, 'ja');
    expect(await screen.findByText('新しいコメント 3 件')).toBeTruthy();
  });
});

describe('màn chọn góp ý', () => {
  it('AC-10-38: chọn sẵn góp ý mới của người; chữ xem trước trùng yêu cầu; chọn, ghi thêm và giao bằng bàn phím', async () => {
    const { ui, user, started, navigate } = await open({ entries: [...VIEW.entries, fakeEntry(6, { body: 'a\u200bb' })] });
    expect(checked(ui)).toEqual([true, true, true, false, false, false]);
    ui.getAllByRole('checkbox')[0]?.focus();
    await user.keyboard(' ');
    ui.getByRole('textbox', { name: 'Ghi thêm cho agent' }).focus();
    await user.keyboard('Giữ API cũ');
    const items = VIEW.entries.map((e) => e.item);
    const frameId = frameOf(ui);
    expect(frameId).toMatch(HEX);
    expect(ui.getByText(/^Dấu ngoặc nhọn trong góp ý hiện thành mã \(ví dụ &lt;\)/)).toBeTruthy();
    expect(preview(ui)).toBe(prFeedbackRequest({ request: VIEW.request, note: 'Giữ API cũ', items, selected: new Set(['C_2', 'C_3']), frameId }).text);
    ui.getByRole('button', { name: 'Giao sửa' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('sessions', S.id));
    expect(started()).toEqual([{ sessionId: S.id, frameId, headSha: READING?.headSha, note: 'Giữ API cũ', items: items.slice(1, 3).map(({ id, contentHash }) => ({ id, contentHash })) }]);
  });

  it('R14: đóng rồi mở lại → mã khung khác', async () => {
    const { ui, user } = await open();
    const frameId = frameOf(ui);
    await user.click(ui.getByRole('button', { name: 'Đóng' }));
    await user.click(await screen.findByRole('button', { name: 'Xem góp ý' }));
    const again = frameOf(within(await screen.findByRole('dialog')));
    expect(again).toMatch(HEX);
    expect(again).not.toBe(frameId);
  });

  it('R13, R14: tên người viết cạnh từng góp ý; bỏ chọn mục đầu → mã trên ô trùng mã trong chữ agent nhận', async () => {
    const { ui, user } = await open();
    const rows = () => within(ui.getByRole('list', { name: 'Các góp ý' })).getAllByRole('listitem');
    expect(rows().map((li) => li.querySelector('strong')?.textContent)).toEqual(VIEW.entries.map((e) => e.item.author));
    await user.click(ui.getAllByRole('checkbox')[0] as HTMLElement);
    expect(rows().map((li) => /G\d/.exec(li.querySelector('label')?.textContent ?? '')?.[0])).toEqual([undefined, 'G1', 'G2', undefined, undefined]);
    expect([...(preview(ui) ?? '').matchAll(/ id="(G\d)" author="(\w+)"/g)].map((m) => [m[1], m[2]])).toEqual([['G1', 'binh'], ['G2', 'chi']]);
  });

  it('AC-03-30: ảnh và HTML trong góp ý chỉ là chữ; không sửa tiếp được thì khoá kèm lý do, "Mở PR mới" được chọn', async () => {
    const { dialog, ui, user, give, started } = await open(target({ newPrReason: 'pr_history_rewritten' }));
    expect(ui.getAllByText(/<img src="https:\/\/example\.test\/a\.png">/).length).toBeGreaterThan(0);
    expect(dialog.querySelector('img')).toBeNull();
    expect(ui.getByRole<HTMLInputElement>('radio', { name: 'Sửa tiếp trong PR này' }).disabled).toBe(true);
    expect(ui.getByRole<HTMLInputElement>('radio', { name: 'Mở PR mới' }).checked).toBe(true);
    expect(ui.getByText(/Lịch sử branch của PR đã bị viết lại/)).toBeTruthy();
    await user.click(give());
    expect(started()).toMatchObject([{ newPr: true }]);
  });

  it('AC-10-39, AC-03-30: vượt trần hoặc chưa chọn gì → khoá, nêu số ký tự vượt', async () => {
    const { ui, user, give } = await open({ entries: [fakeEntry(1, { body: 'x'.repeat(4001) })] });
    expect(ui.getByText('G1 dài 4.001 ký tự, vượt 1 ký tự.')).toBeTruthy();
    expect(give().disabled).toBe(true);
    await user.click(ui.getByRole('checkbox'));
    expect(ui.getByText('Chọn ít nhất một góp ý hoặc ghi thêm cho agent.')).toBeTruthy();
    expect(give().disabled).toBe(true);
  });

  it('AC-10-39: từng góp ý trong trần mà cả yêu cầu quá dài → khoá, nêu số ký tự vượt', async () => {
    const { ui, give } = await open({ entries: [1, 2, 3, 4, 5].map((n) => fakeEntry(n, { body: 'x'.repeat(4000) })) });
    expect(ui.getByText(/^Cả yêu cầu dài 2\d\.\d{3} ký tự, vượt [\d.]+ ký tự\.$/)).toBeTruthy();
    expect(give().disabled).toBe(true);
  });

  it('AC-10-40: PR đang có session sửa → khoá, có nút mở session đó', async () => {
    const block = { reason: 'fix_running' as const, sessionId: OTHER };
    const { ui, user, give, navigate } = await open({ runningSessionId: OTHER, ...target({ blockContinue: block, blockNewPr: block }) });
    expect(give().disabled).toBe(true);
    await user.click(ui.getByRole('button', { name: 'Mở session đang sửa' }));
    expect(navigate).toHaveBeenCalledWith('sessions', OTHER);
  });

  it('AC-10-41: đã giao 3 vòng → vòng thứ 4 có dòng nhắc, vẫn giao được; 2 vòng thì chưa nhắc', async () => {
    const { ui, give } = await open({ rounds: 3 });
    expect(ui.getByText(/^Đã giao sửa 3 vòng trên PR này/)).toBeTruthy();
    expect(give().disabled).toBe(false);
    cleanup();
    expect((await open({ rounds: 2 })).ui.queryByText(/^Đã giao sửa/)).toBeNull();
  });

  it('AC-10-33: góp ý của bot, của chủ PR, đã đánh dấu xong, review đã rút → đúng nhãn từng mục', async () => {
    const { ui } = await open({ entries: [
      fakeEntry(1, { bot: true }), fakeEntry(2, { prAuthor: true }), fakeEntry(3, { resolved: true }), fakeEntry(4, { kind: 'review', reviewState: 'dismissed' }), fakeEntry(5),
    ] });
    const own = new Set(['Bot', 'Chủ PR', 'Đã đánh dấu xong', 'Đã rút']);
    const tags = within(ui.getByRole('list', { name: 'Các góp ý' })).getAllByRole('listitem').map((li) => [...li.querySelectorAll('.sh-badge')].map((b) => b.textContent ?? '').filter((x) => own.has(x)));
    expect(tags).toEqual([['Bot'], ['Chủ PR'], ['Đã đánh dấu xong'], ['Đã rút'], []]);
  });

  it('AC-03-30: thẻ đang "Chờ review" mà phải mở PR mới → khoá, nhờ thành viên khác', async () => {
    const { ui, user, give, navigate } = await open(target({ blockNewPr: { reason: 'card_in_review', cardId: OTHER } }));
    expect(give().disabled).toBe(false);
    await user.click(ui.getByRole('radio', { name: 'Mở PR mới' }));
    expect(give().disabled).toBe(true);
    expect(ui.getByText('Nhờ một thành viên khác bấm "Cần sửa" trên thẻ.')).toBeTruthy();
    await user.click(ui.getByRole('button', { name: 'Mở thẻ' }));
    expect(navigate).toHaveBeenCalledWith('board', OTHER, { kind: 'card', id: OTHER });
  });

  it('AC-03-31: bị từ chối vì góp ý đã đổi → nạp bản mới, giữ mục không đổi và chữ đã ghi, bỏ chọn mục đã đổi', async () => {
    const { engine, set, ui, user, give, navigate } = await open();
    await user.type(ui.getByRole('textbox'), 'Ghi chú');
    engine.handle('pr.feedback.start', () => {
      const [first, ...rest] = VIEW.entries;
      set({ entries: first ? [{ ...first, item: { ...first.item, body: 'Đã sửa lời', contentHash: 'f'.repeat(64) } }, ...rest] : rest });
      throw new ApiFailure(apiError('conflict', 'changed', { reason: 'feedback_changed' }));
    });
    const frameId = frameOf(ui);
    await user.click(give());
    expect(await ui.findByText('Đã sửa lời')).toBeTruthy();
    expect(frameOf(ui)).toMatch(HEX);
    expect(frameOf(ui)).not.toBe(frameId);
    expect(ui.getByRole('alert').textContent).toContain('vừa đổi nên chưa giao');
    expect(checked(ui)).toEqual([false, true, true, false, false]);
    expect(ui.getByText('Vừa đổi hoặc vừa thêm')).toBeTruthy();
    expect(ui.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Ghi chú');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('T-07-32: không đọc được quy tắc của nhóm → nói rõ như hộp Session mới, không chỉ hiện mã lỗi', async () => {
    const { engine, ui, user, give } = await open();
    engine.handle('pr.feedback.start', () => { throw new ApiFailure(apiError('validation_failed', 'fake', { reason: 'team_rules_unreadable' })); });
    await user.click(give());
    expect((await ui.findByRole('alert')).textContent).toMatch(/^Không đọc được quy tắc hoặc skill của nhóm .*chọn lại branch base\./);
  });

  it('AC-10-37: mất mạng → vẫn hiện bản đã đọc và lý do; phải đọc lại được PR, không tự chuyển sang PR mới', async () => {
    const { ui, give } = await open({ error: 'offline', ...target({ blockContinue: { reason: 'pr_unreadable' } }) });
    expect(ui.getAllByRole('checkbox')).toHaveLength(5);
    expect(ui.getByText(/Không kết nối được tới GitHub\. Đọc lần cuối/)).toBeTruthy();
    expect(ui.getByText('Cần đọc lại được PR trước khi giao.')).toBeTruthy();
    expect(ui.getByRole<HTMLInputElement>('radio', { name: 'Sửa tiếp trong PR này' }).checked).toBe(true);
    expect(give().disabled).toBe(true);
  });

  it('AC-10-37: `gh` chưa đăng nhập → vẫn hiện bản đã đọc, đúng lý do', async () => {
    const { ui, give } = await open({ error: 'not_logged_in', ...target({ blockContinue: { reason: 'pr_unreadable' } }) });
    expect(ui.getAllByRole('checkbox')).toHaveLength(5);
    expect(ui.getByText(/gh chưa đăng nhập GitHub\. Đọc lần cuối/)).toBeTruthy();
    expect(give().disabled).toBe(true);
  });

  it('AC-10-37: chưa đọc được PR lần nào → khoá "Sửa tiếp" kèm lý do dù engine chưa chặn; mở PR mới thì giao được', async () => {
    const { ui, user, give } = await open({ error: 'offline', reading: null, readAt: null, entries: [] });
    await user.type(ui.getByRole('textbox'), 'Sửa lỗi A');
    expect(ui.getByText('Cần đọc lại được PR trước khi giao.')).toBeTruthy();
    expect(give().disabled).toBe(true);
    await user.click(ui.getByRole('radio', { name: 'Mở PR mới' }));
    expect(give().disabled).toBe(false);
  });

  it('R15: chưa có `gh` → chỉ có link PR và ô ghi thêm, giao thì mở PR mới', async () => {
    const { ui, user, give, started } = await open({ error: 'gh_missing', reading: null, readAt: null, entries: [], ...target({ newPrReason: 'gh_missing' }) });
    expect(ui.queryByRole('checkbox')).toBeNull();
    await user.type(ui.getByRole('textbox'), 'Sửa lỗi A');
    await user.click(give());
    expect(started()).toEqual([{ sessionId: S.id, frameId: expect.stringMatching(HEX), headSha: null, items: [], note: 'Sửa lỗi A', newPr: true }]);
  });

  it('AC-10-44: commit không do app đẩy → số commit, người viết, đủ file; chỉ đánh dấu file cần xem kỹ', async () => {
    const files = [{ path: 'src/a.ts', flagged: false }, { path: 'package.json', flagged: true }];
    const { ui } = await open({ foreign: { count: 2, authors: [{ name: 'binh', bot: false }], files, moreFiles: 4 } });
    const box = within(ui.getByRole('region', { name: '2 commit không do app đẩy' }));
    expect(box.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['package.json Cần xem kỹ', 'src/a.ts']);
    expect(box.getByText('binh')).toBeTruthy();
    expect(box.getByText('Bước kiểm tra sẽ chạy cả code này trên máy bạn.')).toBeTruthy();
    expect(box.getByText(/Còn 4 file khác/)).toBeTruthy();
  });

  it('AC-10-44: commit lạ đổi .aidev/ → không ghi câu bước kiểm tra chạy code này, vì PR mới tách từ trước chúng', async () => {
    const foreign = { count: 1, authors: [{ name: 'binh', bot: false }], files: [{ path: '.aidev/checks.yaml', flagged: true }], moreFiles: 0 };
    const { ui } = await open({ foreign, ...target({ newPrReason: 'pr_config_changed' }) });
    expect(ui.getByText('.aidev/checks.yaml')).toBeTruthy();
    expect(ui.queryByText(/^Bước kiểm tra sẽ chạy cả code này/)).toBeNull();
  });
});

it.each(['vi', 'ja'] as const)('%s: mã từ chối nào của lệnh giao sửa và của lần đẩy tiếp vào PR cũng có câu riêng', (lng) => {
  const i18n = createI18n(lng);
  const missing = [...PR_FEEDBACK_ERROR_REASONS, 'pr_head_moved', 'pr_branch_mismatch'].filter((r) => !i18n.exists(`f10:reason.${r}`, { fallbackLng: [] }));
  expect(missing).toEqual([]);
});
