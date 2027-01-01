// @vitest-environment jsdom
// T-10-17 (F10 R2b): màn session hiện vì sao bước agent dừng vì cấu hình git.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { ApiFailure, apiError, gitConfigFailureView, type GitConfigChange, type GitConfigFailureOutput, type SessionDetail, type SessionGitConfigFailure } from '@aidev/contracts';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import type { Language } from '../../../i18n/i18n.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ state: 'failed', stateReason: 'workspace_error', resumable: true, endedAt: 1_000 });
const change = (over: Partial<GitConfigChange> = {}): GitConfigChange => ({
  file: 'D:/repo/.git/config', scope: 'repo', kind: 'added', key: 'filter.x.clean', values: ['node x.js'], restored: true, ...over,
});
/** Như engine: qua `gitConfigFailureView`. */
const view = (o: GitConfigFailureOutput): SessionGitConfigFailure => ({ stepRunId: fakeId(1, '01R'), stepId: 'code', ...gitConfigFailureView(o) });
const changed = (...changes: GitConfigChange[]) => view({ gitConfig: { changes }, gitConfigError: { cause: 'git_config_changed', message: 'thông báo của engine' } });

function setup(answer: (() => SessionGitConfigFailure | null) | null, session: SessionDetail = S, lng: Language = 'vi') {
  const engine = createFakeEngine();
  engine.handle('session.get', () => session);
  registerFakeTranscript(engine, new Map([[session.id, []]]));
  if (answer) engine.handle('session.gitConfigFailure', answer);
  renderWithEngine(<SessionView sessionId={session.id} />, { engine, lng });
  const asked = () => engine.calls.filter((c) => c.name === 'session.gitConfigFailure');
  return { engine, asked };
}
const panel = (name: string | RegExp = 'Bước code dừng vì cấu hình git') => screen.findByRole('region', { name });
const items = (el: HTMLElement) => within(el).getAllByRole('listitem').map((li) => li.textContent);

describe('Bước dừng vì cấu hình git (F10 R2b, T-10-17)', () => {
  it('liệt kê loại thay đổi, khoá, phạm vi, file, giá trị mới, đã đặt lại hay chưa', async () => {
    const { asked } = setup(() => changed(
      change(),
      change({ kind: 'changed', key: 'remote.origin.url', values: undefined, restored: false }),
      change({ kind: 'removed', key: 'core.sshcommand', values: undefined, scope: 'global', file: 'C:/Users/dev/.gitconfig', restored: false }),
      change({ kind: 'file', key: '', values: undefined, restored: false }),
    ));
    const el = await panel();
    expect(items(el)).toEqual([
      'thêm khoá filter.x.clean đã đặt lạiCấu hình của repo: D:/repo/.git/configGiá trị mới:node x.js',
      'đổi giá trị remote.origin.url chưa đặt lạiCấu hình của repo: D:/repo/.git/configGiá trị không hiện vì có thể chứa bí mật.',
      'xoá khoá core.sshcommand chưa đặt lạiCấu hình toàn cục: C:/Users/dev/.gitconfig',
      'file bị mất, hỏng hoặc mới có chưa đặt lạiCấu hình của repo: D:/repo/.git/config',
    ]);
    expect(el.textContent).toContain('Có thay đổi chưa đặt lại được');
    expect(asked().map((c) => c.input)).toEqual([{ sessionId: S.id }]);
  });

  it('AC-10-72: địa chỉ `origin` app vừa bỏ hiện kèm cách làm; không có thì không hiện', async () => {
    const result = { changes: [change({ kind: 'changed', key: 'remote.origin.url', values: undefined, restored: true, fromMemory: true })] };
    const error = { cause: 'git_config_changed' as const, message: 'x' };
    setup(() => view({ gitConfig: { ...result, droppedOrigin: ['https://khac.example.test/a.git'] }, gitConfigError: error }));
    const el = await panel();
    expect(el.textContent).toContain('đổi giá trị remote.origin.url đã đặt lại');
    expect(el.textContent).toContain('Địa chỉ của origin lúc đó, app vừa bỏ: https://khac.example.test/a.git Nếu chính bạn đổi địa chỉ này thì hãy đặt lại, rồi chạy tiếp.');
    cleanup();
    setup(() => view({ gitConfig: result, gitConfigError: error }));
    expect((await panel()).textContent).not.toContain('app vừa bỏ');
  });

  it('INV-12: token và khoá PEM trong giá trị không có trên màn; ký tự ẩn hiện thành dạng thấy được', async () => {
    const token = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');
    const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC';
    const pem = ['-----BEGIN ', 'PRIVATE KEY-----\n', body, '\n-----END ', 'PRIVATE KEY-----'].join('');
    setup(() => changed(change({ values: [`curl -H ${token}`, `echo "${pem}"`, 'a\u202eb'] })));
    const text = (await panel()).textContent ?? '';
    expect(text).toContain('curl -H');
    expect(text).toContain('a⟨U+202E⟩b');
    for (const secret of [token.slice(0, 12), body]) expect(document.body.innerHTML).not.toContain(secret);
  });

  it('không kiểm được (vượt trần khoá) → hiện thông báo của engine; danh sách / giá trị bị cắt → nói rõ', async () => {
    setup(() => view({ gitConfigError: { cause: 'git_config_unchecked', message: 'config có 513 khoá, quá trần 512' } }));
    const el = await panel();
    expect(el.textContent).toContain('config có 513 khoá, quá trần 512');
    expect(within(el).queryByRole('list')).toBeNull();
    cleanup();
    setup(() => changed(...Array.from({ length: 101 }, () => change({ values: ['x'.repeat(2001)] }))));
    const cut = await panel();
    expect(cut.textContent).toContain('chỉ hiện 100 mục đầu');
    expect(cut.textContent).toContain('Một số giá trị bị cắt ngắn');
    // Hết trần tổng thì mục sau không có giá trị, và khoá này không phải khoá bí mật.
    expect(items(cut).at(-1)).toContain('Giá trị không hiện vì quá dài.');
  });

  it('danh sách bị cắt mà mục hiện ra đều đã đặt lại → không nói mọi thay đổi đã đặt lại, nhắc tự kiểm tra; có mục chưa đặt lại → cảnh báo', async () => {
    const many = (n: number) => Array.from({ length: n }, () => change());
    const text = async (...changes: GitConfigChange[]) => {
      setup(() => changed(...changes));
      const s = (await panel()).textContent ?? '';
      cleanup();
      return s;
    };
    const done = 'đã được đặt lại như trước';
    expect(await text(...many(2))).toContain(done);
    const cut = await text(...many(101));
    expect(cut).not.toContain(done);
    expect(cut).toContain('danh sách không đầy đủ. Hãy tự kiểm tra cấu hình git trước khi chạy tiếp');
    expect(await text(change({ restored: false }), ...many(100))).toContain('Có thay đổi chưa đặt lại được');
  });

  it('không có lỗi loại này → không có khung; session không dừng vì workspace → không hỏi engine; engine cũ → không báo lỗi', async () => {
    const none = setup(() => null);
    await waitFor(() => expect(none.asked()).toHaveLength(1));
    const absent = async () => {
      await screen.findByRole('heading', { name: S.title });
      expect(screen.queryByRole('region', { name: /cấu hình git/ })).toBeNull();
      expect(screen.queryByText(/lý do dừng/)).toBeNull();
    };
    await absent();
    for (const patch of [{ state: 'running', stateReason: null }, { state: 'failed', stateReason: 'step_failed' }] as const) {
      cleanup();
      const { asked } = setup(() => changed(change()), { ...S, ...patch });
      await absent();
      expect(asked()).toEqual([]);
    }
    cleanup();
    const old = setup(null);
    await waitFor(() => expect(old.asked()).toHaveLength(1));
    await absent();
  });

  it('Chạy tiếp gọi session.resume, session chạy lại → khung mất; dừng lần nữa → tải lý do mới', async () => {
    const answers = [changed(change()), changed(change({ key: 'core.hookspath' }))];
    const { engine, asked } = setup(() => answers.shift() ?? null);
    engine.handle('session.resume', () => ({ session: { ...S, state: 'queued', stateReason: null, resumable: false, endedAt: null, updatedAt: S.updatedAt + 1 } }));
    const el = await panel();
    // `failed` không huỷ được (02 §2.2): không đưa nút chắc chắn lỗi.
    expect(within(el).getAllByRole('button').map((b) => b.textContent)).toEqual(['Chạy tiếp']);
    await userEvent.setup().click(within(el).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /cấu hình git/ })).toBeNull());
    expect(engine.calls.filter((c) => c.name === 'session.resume').map((c) => c.input)).toEqual([{ sessionId: S.id }]);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'session', session: { ...S, endedAt: 2_000, updatedAt: S.updatedAt + 2 } }]));
    expect((await panel()).textContent).toContain('core.hookspath');
    expect(asked()).toHaveLength(2);
  });

  it('không resumable → không có nút; tải lỗi → báo mã, thử lại được', async () => {
    let fail = true;
    setup(() => {
      if (fail) throw new ApiFailure(apiError('internal', 'x'));
      return changed(change());
    }, { ...S, resumable: false });
    const alert = await screen.findByText(/Không tải được lý do dừng \(internal\)/, undefined, { timeout: 5000 });
    fail = false;
    await userEvent.setup().click(within(alert).getByRole('button'));
    expect(within(await panel()).queryByRole('button')).toBeNull();
  });

  it('tiếng Nhật', async () => {
    setup(() => changed(change()), S, 'ja');
    const el = await panel('git 設定が原因でステップ code が停止しました');
    expect(within(el).getByRole('button', { name: '続きから実行' })).toBeTruthy();
    expect(items(el)[0]).toContain('キーの追加');
  });
});
