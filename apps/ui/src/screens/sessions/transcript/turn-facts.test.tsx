// @vitest-environment jsdom
// T-06-67: thẻ lượt có % cache (AC-06-24), vạch nén có số token (AC-06-26), lỗi chưa đăng nhập có nút (AC-06-21).
import type { TranscriptEntry } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import type { Language } from '../../../i18n/i18n.ts';
import { ShellContext, type ShellApi } from '../../../shell/context.tsx';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';

beforeAll(() => installFakeLayout());
afterEach(() => {
  cleanup();
  delete (globalThis as { aidev?: unknown }).aidev;
});

const S = fakeId(101);
type Item = TranscriptEntry['item'];
const turn = (provider = 'claude'): Item => ({ type: 'turn', agent: { provider, model: 'opus' } });
const call = (input: number, cacheRead: number): Item => ({ type: 'usage', scope: 'call', input, output: 1, cacheRead, cacheWrite: 0 });
/** Mỗi phần tử: mục và số của step run chứa nó. */
const entries = (...items: [Item, number?][]): TranscriptEntry[] =>
  items.map(([item, run = 1], i) => ({ id: `${S}:x${i + 1}`, stepRunId: fakeId(run, '01S'), turn: 1, ts: 1_000 + i, item }));

async function show(list: TranscriptEntry[], { lng = 'vi', shell = {} }: { lng?: Language; shell?: Partial<ShellApi> } = {}) {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, new Map([[S, list]]));
  renderWithEngine(<ShellContext.Provider value={shell as ShellApi}><ConversationTab sessionId={S} /></ShellContext.Provider>, { engine, lng });
  return within(await screen.findByRole('log'));
}

it.each<[Language, string]>([
  ['vi', 'claude · opus · lượt 1 · cache 75%'],
  ['ja', 'claude · opus · ターン 1 · キャッシュ 75%'],
])('AC-06-24: cache % cộng các lần gọi của lượt, làm tròn như engine, bỏ số cộng dồn cả phiên (%s)', async (lng, text) => {
  const log = await show(entries([turn()], [call(1_000, 500)], [call(1_000, 999)], [{ type: 'usage', scope: 'session_total', input: 9_000, output: 1, cacheRead: 0, cacheWrite: 0 }]), { lng });
  log.getByText(text);
});

it('AC-06-24: hai reviewer chạy cùng lúc, số của ai vào thẻ của người đó', async () => {
  const log = await show(entries([turn(), 1], [turn('codex'), 2], [call(100, 90), 1], [call(100, 10), 2]));
  log.getByText('claude · opus · lượt 1 · cache 90%');
  log.getByText('codex · opus · lượt 1 · cache 10%');
});

it('AC-06-24: provider không báo theo từng lần gọi, hay lượt chưa gọi model, thì không ghi %', async () => {
  const log = await show(entries([turn('codex'), 1], [{ type: 'usage', scope: 'session_total', input: 9_000, output: 1, cacheRead: 8_000, cacheWrite: 0 }, 1], [turn(), 2], [call(0, 0), 2]));
  log.getByText('codex · opus · lượt 1');
  log.getByText('claude · opus · lượt 1');
});

const packed = (postTokens?: number): Item => ({ type: 'compacted', trigger: 'auto', preTokens: 180_000, ...(postTokens !== undefined && { postTokens }) });
it.each<[Language, number | undefined, string]>([
  ['vi', 20_000, 'Đã nén từ 180.000 xuống 20.000 token.'],
  ['ja', 20_000, '180,000 トークンから 20,000 トークンに圧縮しました。'],
  ['vi', undefined, 'Ngữ cảnh của agent đã được nén.'],
])('AC-06-26: vạch nén ghi số token; SDK không báo số sau khi nén thì giữ câu cũ (%s, %s)', async (lng, post, text) => {
  (await show(entries([turn()], [packed(post)]), { lng })).getByText(text);
});

const authError: Item = { type: 'error', code: 'auth', message: 'x', retryable: false };

it('AC-06-21: chưa đăng nhập → nút mở Settings › Agent tới đúng provider', async () => {
  const navigate = vi.fn();
  const log = await show(entries([turn()], [authError]), { shell: { navigate } });
  log.getByText('claude chưa đăng nhập.');
  await userEvent.click(log.getByRole('button', { name: 'Đăng nhập claude' }));
  expect(navigate.mock.calls).toEqual([['settings', 'agent', { kind: 'provider', id: 'claude' }]]);
});

it('AC-06-21: ở cửa sổ session thì mở ở cửa sổ chính', async () => {
  const focused: unknown[] = [];
  const navigate = vi.fn();
  (globalThis as { aidev?: unknown }).aidev = { window: { focusMain: (x: unknown) => void focused.push(x), onNavigate: () => () => {} } };
  const log = await show(entries([turn()], [authError]), { lng: 'ja', shell: { navigate, windowKind: 'session', windowProjectId: fakeId(9) } });
  await userEvent.click(log.getByRole('button', { name: 'claude にログイン' }));
  expect(focused).toMatchObject([{ screen: 'settings', location: 'agent', target: { kind: 'provider', id: 'claude' } }]);
  expect(navigate).not.toHaveBeenCalled();
});

it('AC-06-21: lỗi khác, hay chưa tải dòng mở lượt, thì không có nút', async () => {
  const log = await show(entries([turn(), 1], [{ ...authError, code: 'timeout' }, 1], [authError, 2]));
  log.getByText('Lượt agent gặp lỗi (timeout).');
  log.getByText('Lượt agent gặp lỗi (auth).');
  expect(log.queryByRole('button')).toBeNull();
});
