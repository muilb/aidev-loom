// @vitest-environment jsdom
// T-13-18: bấm event ở màn Audit → mở session tại event đó (F13 R5); dòng `decision_*` mở được thẻ quyết định kèm state đã
// gửi (F13 R8). Dựng cả khung F16 với màn Audit và màn Sessions thật trên engine giả.
import { ApiFailure, apiError, type AuditEventView, type DomainEventView, type Id, type SessionDetail } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App.tsx';
import { createDevEngine, createFakeEngine, type FakeEngine } from '../src/dev/fake-engine.ts';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeAudit } from '../src/screens/audit/fake.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { fakeEvent, registerFakeEvents } from '../src/screens/sessions/fake/events.ts';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { registerFakeSteps } from '../src/screens/sessions/fake/steps.ts';
import { registerFakeTranscript } from '../src/screens/sessions/fake/transcript.ts';
import { fakeTree } from '../src/screens/sessions/fake/tree.ts';
import { installFakeLayout } from '../src/screens/sessions/test-utils.tsx';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import type { ScreenId } from '../src/screens/ids.ts';
import { installDomStubs } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const REMOVED = '01JC000000000000000000GONE'.replace(/O/g, '0');
const scrolled = vi.fn();

beforeAll(async () => {
  installFakeLayout(4000);
  installDomStubs();
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this);
  };
  await Promise.all([import('../src/screens/audit/index.tsx'), import('../src/screens/sessions/SessionsBody.tsx')]);
});
afterEach(() => {
  cleanup();
  scrolled.mockClear();
  delete (globalThis as { aidev?: unknown }).aidev;
});

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'succeeded', projectId: WEB });
const turns = (s: SessionDetail, n: number) => Array.from({ length: n }, (_, i) => fakeEvent(s.id, i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }));

interface Opts {
  session?: SessionDetail;
  events: DomainEventView[];
  windowProjectId?: Id;
  /** Lần gọi `session.events` có `cursor` thì lỗi khi hàm trả true. */
  failPage?: () => boolean;
}

function engineWith({ session = S, events, failPage = () => false }: Opts): FakeEngine {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'audit', selectedProjectId: API } });
  const inAudit: AuditEventView[] = events.map((e) => ({ ...e, session: { seq: 1, title: session.title, projectId: session.projectId } }));
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeAudit(inAudit).handlers } });
  engine.handle('session.tree', () => fakeTree({ chats: 1, projects: [] }));
  engine.handle('session.get', () => session);
  registerFakeSteps(engine, new Map([[session.id, []]]));
  registerFakeTranscript(engine, new Map([[session.id, []]]));
  registerFakeEvents(
    {
      handle: (name, fn) =>
        engine.handle(name, (input) => {
          if (input.cursor !== undefined && failPage()) throw new ApiFailure(apiError('internal', 'x'));
          return fn(input);
        }),
    },
    new Map([[session.id, events]]),
  );
  return engine;
}

async function openAudit(engine: FakeEngine, windowProjectId?: Id) {
  const windowMode = windowProjectId === undefined ? undefined : ({ kind: 'project', projectId: windowProjectId } as const);
  render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} {...(windowMode && { windowMode })} />);
  const user = userEvent.setup();
  if (windowMode) await user.click(within(await screen.findByRole('navigation')).getByRole('button', { name: 'Audit' }));
  await user.click(await screen.findByRole('checkbox', { name: 'Mọi project' }));
  await screen.findByRole('table', { name: 'Event audit' });
  return user;
}

const activeScreen = (): ScreenId => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('data-screen') as ScreenId;
/** Màn Audit chỉ có dòng của event `e` (event cũ không nằm ở trang đầu của Audit). */
const auditOnly = (engine: FakeEngine, e: DomainEventView | undefined) =>
  engine.handle('audit.list', () => ({ items: [{ ...(e as DomainEventView), session: { seq: 1, title: S.title, projectId: WEB } }], nextCursor: null }));
const statusBar = () => screen.getByRole('contentinfo').textContent;
/** Hàng đang focus trong tab Sự kiện. */
const focusedRow = () => document.activeElement?.closest<HTMLElement>('table.ev-table > tbody > tr') ?? null;
const opened = async (text: string) => {
  await waitFor(() => expect(focusedRow()?.textContent).toContain(text), { timeout: 5000 });
  return focusedRow() as HTMLElement;
};
const eventReads = (engine: FakeEngine) => engine.calls.filter((c) => c.name === 'session.events').length;
/** Màn Audit: bấm loại event ở dòng thứ `i` (mới nhất trước). */
const press = async (user: ReturnType<typeof userEvent.setup>, i: number) => {
  const table = screen.getByRole('table', { name: 'Event audit' });
  await user.click(within(table).getAllByRole('button', { name: /mở session #1 tại event này$/ })[i] as HTMLElement);
};
const goTo = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(screen.getByRole('navigation')).getByRole('button', { name }));

describe('Bấm event ở màn Audit (T-13-18)', () => {
  it('F13 R5: mở session ở tab Sự kiện, đúng hàng bung ra, cuộn tới và nhận focus; project của session thành project đang chọn', async () => {
    const user = await openAudit(engineWith({ events: turns(S, 5) }));
    expect(statusBar()).not.toContain('web-shop');
    await press(user, 2); // mới nhất trước: 5, 4, 3
    const row = await opened('turn=3');
    expect(activeScreen()).toBe('sessions');
    expect(screen.getByRole('tab', { name: 'Sự kiện' }).getAttribute('aria-selected')).toBe('true');
    expect(row.querySelector('details')?.open).toBe(true);
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(document.querySelectorAll('tr[aria-current]')).toHaveLength(1);
    expect(scrolled.mock.calls).toEqual([[row]]);
    expect(statusBar()).toContain('web-shop');
  });

  it('F13 R5, INV-11: event cũ nằm xa → tự tải tới trang có nó rồi dừng; event mới tới giữa chừng không làm mất chỗ', async () => {
    const events = turns(S, 850);
    const engine = engineWith({ events });
    auditOnly(engine, events[59]);
    const user = await openAudit(engine);
    await press(user, 0);
    const row = await opened('turn=60');
    expect(eventReads(engine)).toBe(4); // 200 event một trang, mới nhất trước: trang 4 là event 250 → 51
    await act(async () => {
      engine.emit(`session:${S.id}`, [{ type: 'event', event: fakeEvent(S.id, 851, 'pushed', 'system', {}) }]);
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(document.querySelector('table.ev-table > tbody > tr')?.textContent).toContain('pushed'));
    expect(focusedRow()).toBe(row);
    expect(scrolled.mock.calls).toEqual([[row]]);
    expect(eventReads(engine)).toBe(4);
  });

  it('F13 R5: event ở trang đầu → không tải thêm trang nào', async () => {
    const engine = engineWith({ events: turns(S, 650) });
    const user = await openAudit(engine);
    await press(user, 40); // mới nhất trước: dòng đầu là event 650
    await opened('turn=610');
    expect(eventReads(engine)).toBe(1);
  });

  it('F13 R5: trang sau lỗi → báo lỗi, không gọi lặp; bấm "Tải thêm" thì tìm tiếp tới event', async () => {
    let fail = true;
    const events = turns(S, 450);
    const engine = engineWith({ events, failPage: () => fail });
    auditOnly(engine, events[9]);
    const user = await openAudit(engine);
    await press(user, 0);
    const tab = await screen.findByRole('tabpanel');
    await within(tab).findByRole('alert', undefined, { timeout: 5000 });
    const reads = eventReads(engine);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(eventReads(engine)).toBe(reads);
    fail = false;
    await user.click(within(tab).getByRole('button', { name: 'Tải thêm' }));
    await opened('turn=10');
  });

  it('F13 R5: bấm lại cùng event thì tới lại; tự mở lại session hoặc đổi tab thì không nhảy nữa', async () => {
    const user = await openAudit(engineWith({ events: turns(S, 3) }));
    await press(user, 0);
    await opened('turn=3');
    await goTo(user, 'Audit');
    await press(user, 0);
    await opened('turn=3');
    expect(scrolled).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('tab', { name: 'Hội thoại' }));
    await user.click(screen.getByRole('tab', { name: 'Sự kiện' }));
    await screen.findByRole('table', { name: 'Sự kiện của session' });
    expect(document.querySelector('tr[aria-current]')).toBeNull();
    // Rời session rồi lùi về: màn session dựng lại ở tab Hội thoại.
    await user.click(await screen.findByRole('treeitem', { name: /^Chats/ }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Hội thoại' })).toBeNull());
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect((await screen.findByRole('tab', { name: 'Hội thoại' })).getAttribute('aria-selected')).toBe('true');
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('F16 R5: project đã gỡ khỏi app → vẫn mở session, giữ project đang chọn', async () => {
    const gone = fakeSession({ n: 2, title: 'Cũ', state: 'succeeded', projectId: REMOVED });
    const user = await openAudit(engineWith({ session: gone, events: turns(gone, 1) }));
    const before = statusBar();
    await press(user, 0);
    await opened('turn=1');
    expect(statusBar()).toBe(before);
  });

  it('event không thuộc session nào không bấm được', async () => {
    const engine = engineWith({ events: [] });
    engine.handle('audit.list', () => ({ items: [{ id: 1, ts: 1, sessionId: null, type: 'settings_changed', actor: 'user', payload: { keys: ['language'] }, session: null }], nextCursor: null }));
    await openAudit(engine);
    expect(await screen.findByText('settings_changed', { selector: 'td > code' })).toBeTruthy();
  });

  it('F16 R24: ở cửa sổ project, session của chính nó mở tại chỗ; session của project khác mở ở cửa sổ chính', async () => {
    const focusMain = vi.fn();
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain, onNavigate: () => () => {} } };
    const other = await openAudit(engineWith({ events: turns(S, 1) }), API);
    await press(other, 0);
    // Không kèm đích `event`: main chỉ nhận thẻ approval / provider và bỏ cả lệnh nếu gặp loại lạ.
    expect(focusMain.mock.calls).toEqual([[{ screen: 'sessions', location: S.id, projectId: WEB }]]);
    expect(activeScreen()).toBe('audit');
    cleanup();
    const own = await openAudit(engineWith({ events: turns(S, 1) }), WEB);
    await press(own, 0);
    await opened('turn=1');
    expect(focusMain).toHaveBeenCalledTimes(1);
  });
});

describe('Quyết định ở màn Audit (T-13-18)', () => {
  it('F13 R8: lọc decision_* → bung dòng có thẻ quyết định kèm state đã gửi; bấm loại → đúng thẻ trong session', async () => {
    const engine = createDevEngine();
    render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} />);
    const user = userEvent.setup();
    await user.click(within(await screen.findByRole('navigation')).getByRole('button', { name: 'Audit' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Mọi project' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Loại' }), 'decision');
    const table = await screen.findByRole('table', { name: 'Event audit' });
    await waitFor(() => expect(within(table).queryByText('session_created')).toBeNull());
    const triage = within(table).getAllByRole('row').at(-1) as HTMLElement;
    expect(engine.calls.some((c) => c.name === 'decisions.list')).toBe(false);
    await user.click(triage.querySelector('summary') as HTMLElement);
    const card = await within(triage).findByRole('region', { name: 'triage decide' });
    await user.click(within(card).getByRole('button', { name: 'Xem state đã gửi' }));
    await waitFor(() => expect(card.querySelector('.dc-state')?.textContent).not.toBe(''));

    await user.click(within(triage).getByRole('button', { name: /^decision_made: mở session/ }));
    const row = await opened('decision_made');
    const inSession = await within(row).findByRole('region', { name: 'triage decide' });
    expect(inSession.dataset['decision']).toBe(card.dataset['decision']);
    expect(within(inSession).getByRole('button', { name: 'Xem state đã gửi' })).toBeTruthy();
  });
});
