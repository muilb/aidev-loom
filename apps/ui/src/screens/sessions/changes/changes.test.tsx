// @vitest-environment jsdom
// T-03-18: tab Thay đổi của màn session (F03 R5, R10) trên engine giả.
import { ApiFailure, apiError, type Id, type SessionDetail } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeDiffFile, fakeGit, fakeImplementDiff, registerFakeDiff, type FakeDiff } from '../fake/diff.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { hunkLineNumbers } from './model.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running', git: fakeGit() });

function setup(opts: { session?: SessionDetail; diff?: FakeDiff | null; lng?: 'vi' | 'ja' } = {}) {
  const session = opts.session ?? S;
  const engine = createFakeEngine();
  const store = new Map<Id, FakeDiff>();
  if (opts.diff !== null) store.set(session.id, opts.diff ?? fakeImplementDiff());
  engine.handle('session.get', () => session);
  registerFakeTranscript(engine, new Map([[session.id, []]]));
  registerFakeDiff(engine, store);
  const r = renderWithEngine(<SessionView sessionId={session.id} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  return { ...r, engine, store, user: userEvent.setup() };
}

const diffCalls = (engine: ReturnType<typeof createFakeEngine>, file?: string) =>
  engine.calls.filter((c) => c.name === 'session.diff' && (c.input as { file?: string }).file === file).length;
const row = (path: string) => {
  const b = screen.getAllByRole('button').find((x) => x.querySelector('.cg-path')?.textContent?.endsWith(path));
  if (!b) throw new Error(`không có file ${path}`);
  return b;
};

describe('Tab Thay đổi (F03 R5, T-03-18)', () => {
  it('tab hiện số file; danh sách: trạng thái, đường dẫn, +/−, nhị phân, đổi tên, đường dẫn bảo vệ, runner config', async () => {
    const { user } = setup();
    const tab = await screen.findByRole('tab', { name: 'Thay đổi (7)' });
    expect(screen.getByRole('tab', { name: 'Hội thoại' }).getAttribute('aria-selected')).toBe('true');
    await user.click(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const list = screen.getByRole('list', { name: 'File thay đổi so với base' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(row('src/validate/email.ts').textContent).toBe('Msửa: src/validate/email.ts+42 −3');
    expect(row('src/validate/email.test.ts').textContent).toContain('Athêm mới: ');
    expect(row('src/legacy/old-email.ts').textContent).toContain('Dxoá: ');
    expect(row('src/forms/signup.ts').textContent).toContain('src/forms/register.ts → src/forms/signup.ts');
    expect(row('.github/workflows/ci.yml').textContent).toContain('đường dẫn bảo vệ');
    expect(row('package.json').textContent).toContain('runner config');
    expect(row('docs/logo.png').textContent).toContain('nhị phân');
    expect(row('docs/logo.png').textContent).not.toContain('+');
  });

  it('bung file mới tải hunk của file đó; dòng +/− giữ ký hiệu; nhị phân / quá trần hiện nhãn', async () => {
    const d = fakeImplementDiff();
    d.files.push(fakeDiffFile('src/big.ts', { added: 9000, deleted: 0 }));
    d.hunks = { ...d.hunks, 'src/big.ts': { hunks: '@@ -0,0 +1,9000 @@\n+a\n', truncated: true } };
    const { engine, user } = setup({ diff: d });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (8)' }));
    expect(diffCalls(engine, 'src/validate/email.ts')).toBe(0);
    const b = row('src/validate/email.ts');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    await user.click(b);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    await screen.findByText('+export const emailSchema = z.string().regex(EMAIL);');
    expect(diffCalls(engine, 'src/validate/email.ts')).toBe(1);
    expect(screen.getByText('-const EMAIL = /@/;').classList.contains('cg-del')).toBe(true);
    expect(screen.getByText('@@ -1,3 +1,4 @@').classList.contains('cg-hunk')).toBe(true);
    await user.click(row('docs/logo.png'));
    expect(await screen.findByText('File nhị phân, không hiện nội dung.')).toBeTruthy();
    await user.click(row('src/big.ts'));
    expect(await screen.findByText('File lớn: chỉ hiện phần đầu (tối đa 256 KB).')).toBeTruthy();
    // Thu lại rồi bung lại: không giữ file nào ngoài cái đang bung.
    await user.click(b);
    expect(screen.queryByText('-const EMAIL = /@/;')).toBeNull();
  });

  it('quá 500 file → số trên tab tính cả phần còn lại, dòng "và N file khác"; diff rỗng → câu chưa có thay đổi', async () => {
    const { user } = setup({ diff: { files: [fakeDiffFile('a.ts')], moreFiles: 1200 } });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (1201)' }));
    expect(screen.getByText('Và 1200 file khác (quá 500 file, không hiện).')).toBeTruthy();
    cleanup();
    const r2 = setup({ diff: { files: [] } });
    await r2.user.click(await screen.findByRole('tab', { name: 'Thay đổi (0)' }));
    expect(screen.getByText('Chưa có thay đổi so với base.')).toBeTruthy();
  });

  it('R10: session không có workspace (git null) hoặc engine chưa điền git (vắng) → không có tab, không gọi session.diff', async () => {
    for (const session of [fakeSession({ n: 3, git: null }), fakeSession({ n: 4 })]) {
      const { engine } = setup({ session });
      await screen.findByRole('tab', { name: 'Hội thoại' });
      expect(screen.queryByRole('tab', { name: /^Thay đổi/ })).toBeNull();
      expect(diffCalls(engine)).toBe(0);
      cleanup();
    }
  });

  it('engine trả not_found / unsupported → ẩn tab; lỗi khác → tab vẫn hiện kèm dòng lỗi', async () => {
    const r1 = setup({ diff: null });
    await waitFor(() => expect(diffCalls(r1.engine)).toBe(1));
    await waitFor(() => expect(screen.queryByRole('tab', { name: /^Thay đổi/ })).toBeNull());
    cleanup();
    const unsupported = createFakeEngine();
    unsupported.handle('session.get', () => S);
    registerFakeTranscript(unsupported, new Map([[S.id, []]]));
    renderWithEngine(<SessionView sessionId={S.id} />, { engine: unsupported });
    await waitFor(() => expect(unsupported.calls.some((c) => c.name === 'session.diff')).toBe(true));
    await screen.findByRole('tab', { name: 'Hội thoại' });
    await waitFor(() => expect(screen.queryByRole('tab', { name: /^Thay đổi/ })).toBeNull());
    cleanup();
    const engine = createFakeEngine();
    engine.handle('session.get', () => S);
    registerFakeTranscript(engine, new Map([[S.id, []]]));
    engine.handle('session.diff', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    renderWithEngine(<SessionView sessionId={S.id} />, { engine });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được danh sách thay đổi (internal).');
  });

  it('làm mới theo event agent_turn / step_finished của session, không poll', async () => {
    const { engine, store } = setup();
    await screen.findByRole('tab', { name: 'Thay đổi (7)' });
    expect(diffCalls(engine)).toBe(1);
    store.set(S.id, { files: [fakeDiffFile('a.ts'), fakeDiffFile('b.ts')] });
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 1, ts: 2_000, sessionId: S.id, type: 'tool_blocked', actor: 'system', payload: {} } }]));
    expect(diffCalls(engine)).toBe(1);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'agent_turn', actor: 'agent:coder', payload: {} } }]));
    expect(await screen.findByRole('tab', { name: 'Thay đổi (2)' })).toBeTruthy();
    expect(diffCalls(engine)).toBe(2);
    store.set(S.id, { files: [fakeDiffFile('a.ts')] });
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 3, ts: 2_002, sessionId: S.id, type: 'step_finished', actor: 'system', payload: {} } }]));
    expect(await screen.findByRole('tab', { name: 'Thay đổi (1)' })).toBeTruthy();
    expect(diffCalls(engine)).toBe(3);
  });

  it('phím ← / → / Home / End chuyển tab và đưa focus theo; chỉ tab đang mở trong thứ tự Tab', async () => {
    const { user } = setup();
    const conv = await screen.findByRole('tab', { name: 'Hội thoại' });
    const changes = await screen.findByRole('tab', { name: 'Thay đổi (7)' });
    expect(changes.tabIndex).toBe(-1);
    conv.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(changes);
    expect(changes.getAttribute('aria-selected')).toBe('true');
    expect(changes.tabIndex).toBe(0);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(changes.id);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(conv);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Sự kiện' }));
    await user.keyboard('{End}{ArrowRight}');
    expect(document.activeElement).toBe(conv);
  });

  it('dòng "--- x" / "+++ x" trong thân hunk là xoá / thêm (comment SQL, Lua); tiêu đề trước @@ đầu tiên bị bỏ', async () => {
    const hunks = 'diff --git a/q.sql b/q.sql\nindex 1..2 100644\n--- a/q.sql\n+++ b/q.sql\n@@ -1,3 +1,3 @@\n--- bỏ comment cũ\n+++ thêm dòng ++\n -- giữ nguyên\n';
    const renameOnly = 'diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n';
    const d: FakeDiff = {
      files: [fakeDiffFile('q.sql'), fakeDiffFile('new.ts', { status: 'renamed', oldPath: 'old.ts', added: 0, deleted: 0 })],
      hunks: { 'q.sql': { hunks }, 'new.ts': { hunks: renameOnly } },
    };
    const { user } = setup({ diff: d });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (2)' }));
    await user.click(row('q.sql'));
    await screen.findByText('--- bỏ comment cũ');
    const kinds = [...document.querySelectorAll('.cg-line')].map((l) => [l.textContent?.trimEnd(), l.className.replace('cg-line cg-', '')]);
    expect(kinds).toEqual([
      ['@@ -1,3 +1,3 @@', 'hunk'],
      ['--- bỏ comment cũ', 'del'],
      ['+++ thêm dòng ++', 'add'],
      [' -- giữ nguyên', 'ctx'],
    ]);
    await user.click(row('new.ts'));
    expect(await screen.findByText('Không có thay đổi nội dung (chỉ đổi tên hoặc quyền).')).toBeTruthy();
  });

  it('tên file có ký tự đảo hướng / vô hình hiện ra dạng thấy được, bọc <bdi>; diff hiện ký tự đảo hướng / vô hình / tag', async () => {
    const evil = 'src/safe\u202Egpj.exe\u200B';
    const d: FakeDiff = {
      files: [fakeDiffFile(evil, { status: 'renamed', oldPath: 'a\u2066b' })],
      hunks: { [evil]: { hunks: '@@ -1 +1 @@\n+if (isAdmin) {\u202E } \u2066// cmt\t\u200B\u{E0041}\u2028\n' } },
    };
    const { engine, user } = setup({ diff: d });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (1)' }));
    const path = document.querySelector('.cg-path');
    expect(path?.textContent).toBe('a⟨U+2066⟩b → src/safe⟨U+202E⟩gpj.exe⟨U+200B⟩');
    expect([...(path?.querySelectorAll('bdi') ?? [])].map((b) => b.textContent)).toEqual(['a⟨U+2066⟩b', 'src/safe⟨U+202E⟩gpj.exe⟨U+200B⟩']);
    await user.click(row('gpj.exe⟨U+200B⟩'));
    await waitFor(() => expect(document.querySelectorAll('.cg-line')).toHaveLength(2));
    expect(document.querySelectorAll('.cg-line')[1]?.textContent).toBe('+if (isAdmin) {⟨U+202E⟩ } ⟨U+2066⟩// cmt\t⟨U+200B⟩⟨U+E0041⟩⟨U+2028⟩\n');
    expect(diffCalls(engine, evil)).toBe(1);
  });

  it('F03 R5: đầu tab có tổng file, dòng thêm, dòng xoá; quá 500 file → nói rõ tổng tính trên phần đã liệt kê', async () => {
    const { user } = setup({ diff: { files: [fakeDiffFile('a.ts', { added: 5, deleted: 2 }), fakeDiffFile('b.ts', { added: 7, deleted: 0 })] } });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (2)' }));
    expect(document.querySelector('.cg-total')?.textContent).toBe('2 file +12 −2');
    cleanup();
    const r2 = setup({ diff: { files: [fakeDiffFile('a.ts', { added: 5, deleted: 2 })], moreFiles: 1200 } });
    await r2.user.click(await screen.findByRole('tab', { name: 'Thay đổi (1201)' }));
    expect(document.querySelector('.cg-total')?.textContent).toBe('1201 file +5 −2 (tính trên 1 file đầu)');
  });

  it('F03 R5: "Mở tất cả" tải từng file, file sau chờ file trước (kể cả file lỗi); "Thu tất cả" giữa chừng → phần còn lại không tải', async () => {
    const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts'];
    const { engine, user } = setup({ diff: { files: files.map((f) => fakeDiffFile(f)) } });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (4)' }));
    const waiting: { file: string; finish: (ok: boolean) => void }[] = [];
    engine.handle('session.diff', ({ file = '' }) =>
      new Promise((resolve, reject) => {
        const body = { file: { path: file, hunks: `@@ -1 +1 @@\n+${file}\n`, truncated: false, binary: false } };
        waiting.push({ file, finish: (ok) => (ok ? resolve(body) : reject(new ApiFailure(apiError('internal', 'hỏng')))) });
      }),
    );
    const asked = () => waiting.map((w) => w.file);
    await user.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    await waitFor(() => expect(asked()).toEqual(['a.ts']));
    expect(row('b.ts').getAttribute('aria-expanded')).toBe('false');
    await act(async () => waiting[0]?.finish(false));
    await waitFor(() => expect(asked()).toEqual(['a.ts', 'b.ts']));
    // Tự thu file đang tải: hàng chờ vẫn đi tiếp.
    await user.click(row('b.ts'));
    await waitFor(() => expect(asked()).toEqual(['a.ts', 'b.ts', 'c.ts']));
    await user.click(screen.getByRole('button', { name: 'Thu tất cả' }));
    await act(async () => waiting[2]?.finish(true));
    expect(files.map((f) => row(f).getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false', 'false']);
    expect(asked()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    // Hàng chờ đã bỏ: mở tay lại đúng file đang dở không kéo theo file sau.
    await user.click(row('c.ts'));
    await waitFor(() => expect(asked()).toHaveLength(4));
    await act(async () => waiting[3]?.finish(true));
    await screen.findByText('+c.ts');
    expect(row('d.ts').getAttribute('aria-expanded')).toBe('false');
  });

  it('F03 R5: file đang chờ tải biến mất khi danh sách làm mới → "Mở tất cả" vẫn mở tiếp file còn lại', async () => {
    const { engine, store, user } = setup({ diff: { files: [fakeDiffFile('a.ts'), fakeDiffFile('b.ts')] } });
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (2)' }));
    engine.handle('session.diff', ({ file }) => {
      if (file === 'a.ts') return new Promise(() => undefined);
      return (file === undefined ? { files: [fakeDiffFile('b.ts')], moreFiles: 0 } : { file: { hunks: '@@ -1 +1 @@\n+x\n', truncated: false, binary: false } }) as never;
    });
    store.clear();
    await user.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'agent_turn', actor: 'agent:coder', payload: {} } }]));
    await screen.findByRole('tab', { name: 'Thay đổi (1)' });
    await waitFor(() => expect(row('b.ts').getAttribute('aria-expanded')).toBe('true'));
  });

  it('F03 R5: số dòng cũ / mới theo tiêu đề hunk, nhiều hunk, canh phải; số không nằm trong chữ của diff', () => {
    expect(hunkLineNumbers(['@@ -9,3 +9,2 @@ fn()', ' a', '-b', '+c', ' d', '\\ No newline at end of file', '@@ -120 +119,2 @@', '--- x', '+++ y'])).toEqual([
      '        ', '  9   9 ', ' 10     ', '     10 ', ' 11  11 ', '        ', '        ', '120     ', '    119 ',
    ]);
  });

  it('làm mới lỗi tạm thời sau khi đã có danh sách → giữ danh sách cũ, báo lỗi phía trên', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Thay đổi (7)' }));
    engine.handle('session.diff', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 3, ts: 2_002, sessionId: S.id, type: 'agent_turn', actor: 'agent:coder', payload: {} } }]));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được danh sách thay đổi (internal).');
    expect(within(screen.getByRole('list', { name: 'File thay đổi so với base' })).getAllByRole('listitem')).toHaveLength(7);
  });

  it('JA: nhãn tab và trạng thái file', async () => {
    const { user } = setup({ lng: 'ja' });
    await user.click(await screen.findByRole('tab', { name: '変更 (7)' }));
    expect(row('.github/workflows/ci.yml').textContent).toContain('保護パス');
    expect(row('docs/logo.png').textContent).toContain('バイナリ');
    expect(row('src/legacy/old-email.ts').textContent).toContain('D削除: ');
  });
});
