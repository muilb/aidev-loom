// @vitest-environment jsdom
// T-03-37: event tới đúng lúc lần đọc đầu tiên còn dở thì màn vẫn phải hiện dữ liệu mới, không đứng ở bản đọc trước event.
import type { ApiName, DomainEventType, Id } from '@aidev/contracts';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../dev/fake-engine.ts';
import { useFileHunks, useSessionDiff } from './changes/useSessionDiff.ts';
import { useSessionChecks } from './checks/useSessionChecks.ts';
import { useStepDecisions } from './decisions/useDecisions.ts';
import { fakeSession } from './fake/sessions.ts';
import { PrText } from './header/PrText.tsx';
import { useSessionDetail } from './header/useSessionDetail.ts';
import { useSessionSteps } from './steps/useSessionSteps.ts';
import { renderWithEngine } from './test-utils.tsx';

afterEach(cleanup);

const S = '01J0000000000000000000000S' as Id;
const show = (data: unknown) => <output>{JSON.stringify(data)}</output>;
const Steps = () => show(useSessionSteps(S).data);
const Checks = () => show(useSessionChecks(S).data);
const Decisions = () => show(useStepDecisions(S, 'triage', S).data);
const Diff = () => show(useSessionDiff(S, true).data);
const Hunks = () => (useSessionDiff(S, true), show(useFileHunks(S, 'a.ts').data));
const pushed = (v: string) => ({ id: 1, ts: 1, sessionId: S, type: 'pr_created', actor: 'system', payload: { kind: 'compare', url: `https://example.invalid/${v}`, branch: 'aidev/dev/1-x', baseBranch: 'main' } });

it.each<[string, () => React.ReactNode, ApiName, DomainEventType, (v: string) => unknown]>([
  ['dải bước', Steps, 'session.steps', 'step_finished', (v) => ({ items: [v] })],
  ['tab Kiểm tra', Checks, 'session.checks', 'check_result', (v) => ({ items: [v], nextCursor: null })],
  ['quyết định', Decisions, 'decisions.list', 'decision_made', (v) => ({ items: [{ id: v, stepRunId: S }], nextCursor: null })],
  ['tab Thay đổi', Diff, 'session.diff', 'step_finished', (v) => ({ files: [v], moreFiles: 0 })],
  ['nội dung một file', Hunks, 'session.diff', 'step_finished', (v) => ({ files: [], moreFiles: 0, file: { hunks: v, truncated: false, binary: false } })],
  ['dòng PR', () => <PrText sessionId={S} />, 'session.events', 'pr_created', (v) => ({ items: [pushed(v)], nextCursor: null })],
])('%s: event tới khi lần đọc đầu còn dở → hiện bản sau event', async (_name, View, method, type, reply) => {
  let version = 'ban-cu';
  const held: (() => void)[] = [];
  const engine = Object.assign(createFakeEngine(), {
    // Trả thẳng, không qua schema: test này chỉ xét lúc nào thì đọc lại.
    call: ((name: string): Promise<unknown> => {
      expect(name).toBe(method);
      // Engine đọc dữ liệu lúc nhận lệnh; câu trả lời tới sau.
      const answer = reply(version);
      return version === 'ban-cu' ? new Promise((ok) => held.push(() => ok(answer))) : Promise.resolve(answer);
    }) as FakeEngine['call'],
  });
  renderWithEngine(<View />, { engine });
  await waitFor(() => expect(held.length).toBeGreaterThan(0));
  version = 'ban-moi';
  act(() => engine.emit(`session:${S}`, [{ type: 'event', event: { id: 1, ts: 1, sessionId: S, type, actor: 'system', payload: {} } }]));
  act(() => held.forEach((answer) => answer()));
  await waitFor(() => expect(document.body.textContent).toContain('ban-moi'));
  expect(document.body.textContent).not.toContain('ban-cu');
});

it('phần đầu màn: tin "đã huỷ" tới khi lần đọc đầu còn dở → không bị bản "đang chạy" ghi đè, và không nhảy qua lại', async () => {
  const running = fakeSession({ state: 'running' });
  const cancelled = { ...running, state: 'cancelled' as const, updatedAt: running.updatedAt + 1 };
  let now: typeof running | typeof cancelled = running;
  const held: (() => void)[] = [];
  const engine = Object.assign(createFakeEngine(), {
    call: ((): Promise<unknown> => {
      const answer = now;
      return answer === running ? new Promise((ok) => held.push(() => ok(answer))) : Promise.resolve(answer);
    }) as FakeEngine['call'],
  });
  const seen: (string | undefined)[] = [];
  const Header = () => {
    const state = useSessionDetail(running.id).data?.state;
    if (seen.at(-1) !== state) seen.push(state);
    return show(state);
  };
  renderWithEngine(<Header />, { engine });
  await waitFor(() => expect(held).toHaveLength(1));
  now = cancelled;
  act(() => engine.emit(`session:${running.id}`, [{ type: 'session', session: cancelled }]));
  act(() => held.forEach((answer) => answer()));
  await waitFor(() => expect(document.body.textContent).toContain('cancelled'));
  await new Promise((r) => setTimeout(r, 50));
  expect(seen.slice(seen.indexOf('cancelled'))).toEqual(['cancelled']);
});
