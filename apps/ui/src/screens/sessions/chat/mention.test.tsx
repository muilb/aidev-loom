// @vitest-environment jsdom
import type { SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';
import { activeMention, insertPath } from './mention.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = fakeId(77);
/** Engine đã lọc readScope / nhạy cảm / .gitignore: UI chỉ hiện đúng những gì engine trả. */
const FILES = [
  { path: 'src', kind: 'dir' as const },
  { path: 'src/auth/login.ts', kind: 'file' as const },
  { path: 'src/auth/session.ts', kind: 'file' as const },
  { path: 'README.md', kind: 'file' as const },
];

async function setup(patch: Partial<SessionDetail> = {}) {
  const engine = createFakeEngine();
  const s = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', projectId: PROJECT, ...patch });
  engine.handle('session.get', () => s);
  registerFakeTranscript(engine, new Map());
  engine.handle('project.files', ({ prefix }) => ({ items: FILES.filter((f) => f.path.startsWith(prefix ?? '')) }));
  engine.handle('input.submit', () => ({ session: s }));
  const r = renderWithEngine(<ChatPane sessionId={s.id} />, { engine });
  await screen.findByRole('textbox', { name: 'Tin nhắn' });
  return r;
}

const box = () => screen.getByRole('textbox', { name: 'Tin nhắn' }) as HTMLTextAreaElement;
// Chỉ option của danh sách gợi ý (khung ô nhập còn có <select> provider + model).
const list = () => within(screen.getByRole('listbox', { name: 'Gợi ý file' }));
const options = () => list().getAllByRole('option').map((o) => o.textContent);

describe('Gợi ý @ đường dẫn file (F04 R4)', () => {
  it('F04 R4: activeMention / insertPath — chỉ `@` đầu từ, file chèn đường dẫn, thư mục giữ @ để gợi ý tiếp', () => {
    expect(activeMention('xem @src/a', 10)).toEqual({ start: 4, prefix: 'src/a' });
    expect(activeMention('mail a@b', 8)).toBeNull();
    expect(activeMention('@src x', 6)).toBeNull();
    const m = { start: 4, prefix: 'src/a' };
    expect(insertPath('xem @src/a nhé', m, 10, { path: 'src/auth/login.ts', kind: 'file' })).toEqual({
      text: 'xem src/auth/login.ts  nhé',
      caret: 22,
      keepOpen: false,
    });
    expect(insertPath('@s', { start: 0, prefix: 's' }, 2, { path: 'src/', kind: 'dir' }).text).toBe('@src/');
  });

  it('F04 R4: gõ @ → gợi ý từ project.files (prefix, limit ≤ 50); ↓ + Enter chèn đường dẫn, không gửi tin', async () => {
    const user = userEvent.setup();
    const { engine } = await setup();
    await user.type(box(), 'giải thích @src/auth');
    await waitFor(() => expect(options()).toEqual(['src/auth/login.ts', 'src/auth/session.ts']));
    const last = engine.calls.filter((c) => c.name === 'project.files').at(-1);
    expect(last?.input).toEqual({ projectId: PROJECT, prefix: 'src/auth', limit: 50 });
    expect(box().getAttribute('aria-controls')).toBe(screen.getByRole('listbox', { name: 'Gợi ý file' }).id);

    await user.keyboard('{ArrowDown}');
    expect(list().getByRole('option', { selected: true }).textContent).toBe('src/auth/session.ts');
    expect(box().getAttribute('aria-activedescendant')).toBe(list().getByRole('option', { selected: true }).id);
    await user.keyboard('{Enter}');
    expect(box().value).toBe('giải thích src/auth/session.ts ');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(engine.calls.some((c) => c.name === 'input.submit')).toBe(false);

    // Danh sách đóng → Enter gửi như thường.
    await user.keyboard('{Enter}');
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'input.submit')).toBe(true));
  });

  it('F04 R4, NFR-09: Esc đóng gợi ý; chọn thư mục giữ @ và gợi ý tiếp bên trong', async () => {
    const user = userEvent.setup();
    await setup();
    await user.type(box(), '@s');
    await waitFor(() => expect(options()).toContain('src/'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.clear(box());
    await user.type(box(), '@s');
    await waitFor(() => expect(options()[0]).toBe('src/'));
    await user.click(list().getByRole('option', { name: 'src/' }));
    expect(box().value).toBe('@src/');
    await waitFor(() => expect(options()).toEqual(['src/auth/login.ts', 'src/auth/session.ts']));
  });

  it('T-12-73: trình duyệt trả Promise từ `scrollIntoView` (jsdom không có hàm này) → đổi dòng, đóng, chọn file, rời màn đều còn giao diện', async () => {
    const user = userEvent.setup();
    const scroll = vi.fn(() => Promise.resolve());
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
    try {
      const { unmount } = await setup();
      const type = async () => {
        await user.clear(box());
        await user.type(box(), '@src/auth');
        await waitFor(() => expect(options()).toHaveLength(2));
      };
      for (const keys of ['{ArrowDown}{Escape}', '{ArrowUp}{Enter}', '{Backspace>9/}']) {
        await type();
        await user.keyboard(keys);
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
        expect(box().isConnected).toBe(true);
      }
      await type();
      expect(unmount).not.toThrow();
      expect(scroll).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('AC-04-05 (UI): chat không có project → không gọi project.files, không có gợi ý', async () => {
    const user = userEvent.setup();
    const { engine } = await setup({ projectId: null });
    await user.type(box(), 'xem @src');
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(engine.calls.some((c) => c.name === 'project.files')).toBe(false);
  });
});
