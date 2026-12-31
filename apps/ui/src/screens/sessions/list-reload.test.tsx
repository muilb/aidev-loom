// @vitest-environment jsdom
// T-03-38: tin tới lúc danh sách còn đang đọc thì không được mất, và bản đọc cũ hơn không được ghi đè lên tin.
import { DEFAULT_PROJECT_SETTINGS, type Project, type SessionNode, type SessionTree } from '@aidev/contracts';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../dev/fake-engine.ts';
import { JEV_REFRESH_MS, useJevStatus } from '../../shell/status/jev.ts';
import { useChatList } from './chats/useChatList.ts';
import { fakeNode, fakeProject, fakeTree } from './fake/tree.ts';
import { renderWithEngine } from './test-utils.tsx';
import { REFETCH_DEBOUNCE_MS, useSessionTree } from './tree/useSessionTree.ts';

afterEach(() => (vi.useRealTimers(), cleanup()));

const P = fakeProject(1, 'web-shop');
const show = (data: unknown) => <output>{JSON.stringify(data)}</output>;
const text = () => document.body.textContent;

/** Engine đọc dữ liệu lúc nhận lệnh; mỗi câu trả lời chỉ tới khi test cho đi. */
function heldEngine(read: () => unknown) {
  const held: (() => void)[] = [];
  const engine = Object.assign(createFakeEngine(), {
    call: ((): Promise<unknown> => {
      const answer = read();
      return new Promise((ok) => held.push(() => ok(answer)));
    }) as FakeEngine['call'],
  });
  return { engine, held, answer: () => act(async () => held.shift()?.()) };
}
const upsert = (engine: FakeEngine, node: SessionNode) => act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: P.id, parentId: null, node }]));
const quiet = () => act(() => new Promise((ok) => setTimeout(ok, REFETCH_DEBOUNCE_MS + 60)));

const running = fakeNode(1, { title: 'Việc', state: 'running' });
const done = { ...running, state: 'succeeded' as const, updatedAt: running.updatedAt + 1 };
const treeOf = (n: SessionNode): SessionTree => fakeTree({ chats: 0, projects: [{ project: P, roots: [n] }] });

function setupTree(filter: 'all' | 'failed') {
  let now = running;
  const seen: (string | undefined)[] = [];
  const e = heldEngine(() => treeOf(now));
  let reload = () => {};
  const View = () => {
    const d = useSessionTree(filter, '');
    reload = d.reload;
    const state = d.tree?.projects[0]?.roots[0]?.state;
    if (seen.at(-1) !== state) seen.push(state);
    return show(state);
  };
  renderWithEngine(<View />, { engine: e.engine });
  return { ...e, seen, reload: () => act(() => reload()), finish: () => ((now = done), upsert(e.engine, done)) };
}

it('cây session: tin tới khi lần đọc đầu còn dở → hiện ngay bản mới, không đọc thêm', async () => {
  const t = setupTree('all');
  t.finish();
  await t.answer();
  expect(t.seen).toEqual(['succeeded']);
  await quiet();
  expect(t.held).toHaveLength(0);
});

it('cây session: tin tới khi đang đọc lại → bản đọc cũ không ghi đè lên tin', async () => {
  const t = setupTree('all');
  await t.answer();
  t.reload();
  t.finish();
  await t.answer();
  expect(t.seen).toEqual(['running', 'succeeded']);
});

it('cây session đang lọc: tin tới khi đang đọc → lần đọc đó vẫn hiện, rồi đọc thêm đúng một lần', async () => {
  const t = setupTree('failed');
  t.finish();
  await quiet();
  t.finish();
  await quiet();
  expect(t.held).toHaveLength(1);
  await t.answer();
  expect([t.seen.at(-1), t.held.length]).toEqual(['running', 1]);
  await t.answer();
  await quiet();
  expect([t.seen.at(-1), t.held.length]).toEqual(['succeeded', 0]);
});

it('danh sách chat: tin tới khi lần đọc đầu còn dở → vẫn hiện chat mới', async () => {
  let title = 'ban-cu';
  const { engine, held, answer } = heldEngine(() => ({ items: [{ title }], nextCursor: null }));
  const View = () => show(useChatList('').items);
  renderWithEngine(<View />, { engine });
  await waitFor(() => expect(held).toHaveLength(1));
  title = 'ban-moi';
  upsert(engine, fakeNode(2, { workflowId: 'chat' }));
  await quiet();
  await answer();
  await waitFor(() => expect(held).toHaveLength(1));
  await answer();
  await waitFor(() => expect(text()).toContain('ban-moi'));
});

it('số lần hỏi Jev: tin tới khi lần đọc đầu còn dở → số cập nhật khi đọc xong', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const project = { ...P, settings: { ...DEFAULT_PROJECT_SETTINGS, decisions: { ...DEFAULT_PROJECT_SETTINGS.decisions, mode: 'on', shadow: false } } } as Project;
  let calls = 1;
  const held: (() => void)[] = [];
  const engine = Object.assign(createFakeEngine(), {
    call: ((name: string): Promise<unknown> => {
      if (name !== 'decisions.status') return Promise.resolve({ teamConstraints: { restrict: {} } });
      const answer = { usageDay: { calls } };
      return new Promise((ok) => held.push(() => ok(answer)));
    }) as FakeEngine['call'],
  });
  const View = () => show(useJevStatus(project).callsToday);
  renderWithEngine(<View />, { engine });
  await waitFor(() => expect(held).toHaveLength(1));
  calls = 2;
  upsert(engine, running);
  await act(async () => undefined);
  // Hết khoảng gộp trong lúc lần đọc đầu vẫn còn dở.
  await act(async () => vi.advanceTimersByTime(JEV_REFRESH_MS));
  await act(async () => held.shift()?.());
  await waitFor(() => expect(held).toHaveLength(1));
  await act(async () => held.shift()?.());
  await waitFor(() => expect(text()).toBe('2'));
});
