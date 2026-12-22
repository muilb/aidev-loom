// @vitest-environment jsdom
// T-16-34: mục Jev của thanh trạng thái Phase 2 (F16 R7): `Jev tắt` / `Jev bật · N lần hôm nay` / `Jev shadow` theo
// project đang chọn + `decisions.status`; bấm → Settings › Jev hoặc Projects › tab Agent; hẹp cửa sổ theo AC-16-09.
import {
  BUILTIN_DECISION_POINTS,
  DEFAULT_PROJECT_SETTINGS,
  type DecisionsStatus,
  type ProjectDecisionsSettings,
  type SessionNode,
  type TeamRestrict,
} from '@aidev/contracts';
import { act, cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { fakeProjectConfig } from '../../src/screens/projects/fake-config.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenExtra, useShell } from '../../src/shell/context.tsx';
import { JEV_REFRESH_MS } from '../../src/shell/status/jev.ts';
import { installDomStubs, renderShellApp, setWindowWidth } from './helpers.tsx';

beforeAll(installDomStubs);

const P1 = '01JF0000000000000000000001';
const NOW = Date.parse('2026-12-10T10:00:00.000Z');

function decisionsStatus(calls: number): DecisionsStatus {
  return {
    provider: 'jev',
    profile: 'typesafe',
    keyEnv: 'TYPESAFE_API_KEY',
    model: 'jev-1.14.0',
    key: 'ok',
    usageDay: { calls, inputTokens: calls * 100, outputTokens: 0 },
    usageMonth: { calls: calls * 10, inputTokens: 0, outputTokens: 0 },
    points: BUILTIN_DECISION_POINTS.map((point) => ({ point, threshold: null, mode: 'shadow' as const, auto30d: 0, escalated30d: 0 })),
  };
}

interface Seed {
  decisions?: ProjectDecisionsSettings;
  restrict?: TeamRestrict;
  /** Số lần gọi trả về theo thứ tự đọc; hết danh sách thì giữ số cuối. `'fail'` = `decisions.status` lỗi. */
  calls?: number[] | 'fail';
}

function engineWith(seed: Seed = {}): FakeEngine {
  const engine = createFakeEngine();
  engine.handle('providers.status', () => ({ items: [] }));
  engine.handle('isolation.status', () => ({ level: 'A', supported: ['A'], sensitive: [], protectedPaths: [] }));
  engine.handle('projects.list', () => ({
    items: [
      {
        project: {
          id: P1,
          name: 'web-shop',
          path: 'C:\\repos\\web-shop',
          createdAt: NOW - 86_400_000,
          remote: null,
          baseBranch: 'origin/main',
          lastFetchAt: null,
          identity: null,
          trust: { state: 'trusted' },
          health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false },
          settings: { ...DEFAULT_PROJECT_SETTINGS, decisions: seed.decisions ?? DEFAULT_PROJECT_SETTINGS.decisions },
        },
        running: 0,
        waiting: 0,
      },
    ],
  }));
  engine.handle('project.config', () => fakeProjectConfig({ team: { restrict: seed.restrict ?? {} } }));
  let reads = 0;
  engine.handle('decisions.status', () => {
    if (seed.calls === 'fail') throw new Error('boom');
    const list = seed.calls ?? [0];
    return decisionsStatus(list[Math.min(reads++, list.length - 1)] ?? 0);
  });
  return engine;
}

const bar = () => within(screen.getByRole('contentinfo'));
const reads = (engine: FakeEngine, name: string) => engine.calls.filter((c) => c.name === name).length;

const node = (n: number): SessionNode => ({
  id: `01JF00000000000000000000${String(n).padStart(2, '0')}`,
  seq: n,
  title: `Session ${n}`,
  workflowId: 'implement',
  workflowTitle: 'Implement',
  state: 'running',
  waitingFor: null,
  queueReason: null,
  resumable: false,
  childCount: 0,
  needsYouDescendant: false,
  pinned: false,
  archived: false,
  updatedAt: n,
  branch: null,
  prUrl: null,
});

/** Thay màn Sessions bằng nút chọn project P1, màn Projects bằng phần ghi project + tab đang mở. */
function withProbes() {
  const sessions = getScreen('sessions') as { component: unknown };
  const projects = getScreen('projects') as { component: unknown };
  const originals = [sessions.component, projects.component];
  sessions.component = function SelectProbe() {
    const shell = useShell();
    return (
      <button type="button" onClick={() => shell.selectProject(P1)}>
        select-P1
      </button>
    );
  };
  projects.component = function ProjectsProbe() {
    const shell = useShell();
    const [extra] = useScreenExtra('projects');
    return <output aria-label="projects-probe">{`${shell.state.locations.projects ?? '-'}|${extra.tab ?? '-'}`}</output>;
  };
  return () => {
    [sessions.component, projects.component] = originals;
  };
}

async function renderSelected(engine: FakeEngine, lng: 'vi' | 'ja' = 'vi') {
  await renderShellApp(lng, { engine });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'select-P1' }));
  await bar().findByRole('button', { name: /web-shop/ });
  return user;
}

let restore: () => void = () => {};
afterEach(() => {
  restore();
  cleanup();
  vi.useRealTimers();
  setWindowWidth(1280, false);
});

describe('Mục Jev Phase 2 (T-16-34, F16 R7)', () => {
  it('F16 R7: project mặc định (Jev tắt) → "Jev tắt", không đọc decisions.status / project.config; bấm → Settings › Jev', async () => {
    restore = withProbes();
    const engine = engineWith();
    const user = await renderSelected(engine);
    const item = bar().getByRole('button', { name: 'Jev tắt' });
    expect(item.getAttribute('title')).toBe('Jev — mở Settings › Jev');
    await user.click(item);
    expect(screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('aria-label')).toBe('Settings');
    expect(reads(engine, 'decisions.status')).toBe(0);
    expect(reads(engine, 'project.config')).toBe(0);
  });

  it('F16 R7: chưa chọn project → "Jev tắt", bấm → Settings › Jev', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: false } });
    await renderShellApp('vi', { engine });
    await bar().findByText('Chưa chọn project');
    expect(bar().getByRole('button', { name: 'Jev tắt' }).getAttribute('title')).toBe('Jev — mở Settings › Jev');
    expect(reads(engine, 'decisions.status')).toBe(0);
  });

  it('F16 R7: project bật Jev → "Jev bật · N lần hôm nay" (decisions.status.usageDay.calls); bấm → Projects › project › tab Agent', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: false }, calls: [12] });
    const user = await renderSelected(engine);
    const item = await bar().findByRole('button', { name: 'Jev bật · 12 lần hôm nay' });
    expect(item.getAttribute('title')).toBe('Jev của web-shop — mở Projects › web-shop › tab Agent');
    expect(engine.calls.find((c) => c.name === 'project.config')?.input).toEqual({ projectId: P1 });
    await user.click(item);
    expect((await screen.findByRole('status', { name: 'projects-probe' })).textContent).toBe(`${P1}|agent`);
  });

  it('F16 R7: decisions.status lỗi hoặc chưa về → "Jev bật" không kèm số', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: false }, calls: 'fail' });
    await renderSelected(engine);
    await vi.waitFor(() => expect(reads(engine, 'decisions.status')).toBeGreaterThan(0));
    expect(bar().getByRole('button', { name: 'Jev bật' })).toBeTruthy();
  });

  it('F16 R7: project bật + shadow → "Jev shadow", không đọc decisions.status; bấm → tab Agent', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: true }, calls: [5] });
    const user = await renderSelected(engine);
    const item = await bar().findByRole('button', { name: 'Jev shadow' });
    await user.click(item);
    expect((await screen.findByRole('status', { name: 'projects-probe' })).textContent).toBe(`${P1}|agent`);
    expect(reads(engine, 'decisions.status')).toBe(0);
  });

  it('F16 R7: project tắt nhưng có đặt shadow (khác mặc định) → "Jev tắt", bấm → tab Agent của project', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'off', shadow: true } });
    const user = await renderSelected(engine);
    const item = bar().getByRole('button', { name: 'Jev tắt' });
    expect(item.getAttribute('title')).toBe('Jev của web-shop — mở Projects › web-shop › tab Agent');
    await user.click(item);
    expect((await screen.findByRole('status', { name: 'projects-probe' })).textContent).toBe(`${P1}|agent`);
    expect(reads(engine, 'project.config') + reads(engine, 'decisions.status')).toBe(0);
  });

  it('F12 R19 (02 §12.1): nhóm chặn (restrict.decisions: deny) → "Jev tắt" dù project bật, tooltip nói lý do, bấm → tab Agent', async () => {
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: false }, restrict: { decisions: 'deny' }, calls: [7] });
    const user = await renderSelected(engine);
    await vi.waitFor(() => expect(bar().getByRole('button', { name: 'Jev tắt' }).getAttribute('title')).toMatch(/cấu hình nhóm của web-shop/));
    await user.click(bar().getByRole('button', { name: 'Jev tắt' }));
    expect((await screen.findByRole('status', { name: 'projects-probe' })).textContent).toBe(`${P1}|agent`);
  });

  it('F16 R8: số lần làm mới theo topic sessions, tối đa một lần mỗi JEV_REFRESH_MS; không có event thì không đọc lại (không poll)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    restore = withProbes();
    const engine = engineWith({ decisions: { mode: 'on', shadow: false }, calls: [1, 4, 6] });
    const upsert = (i: number) => act(async () => engine.emit('sessions', [{ type: 'session_upsert', projectId: P1, parentId: null, node: node(i) }]));
    await renderSelected(engine);
    await bar().findByRole('button', { name: 'Jev bật · 1 lần hôm nay' });
    const before = reads(engine, 'decisions.status');
    await act(async () => vi.advanceTimersByTime(JEV_REFRESH_MS * 3));
    expect(reads(engine, 'decisions.status')).toBe(before);
    // Đã yên quá JEV_REFRESH_MS → event đầu đọc lại ngay.
    await upsert(1);
    await act(async () => vi.advanceTimersByTime(50));
    await bar().findByRole('button', { name: 'Jev bật · 4 lần hôm nay' });
    expect(reads(engine, 'decisions.status')).toBe(before + 1);
    // Event dồn trong JEV_REFRESH_MS → gộp thành một lần đọc ở cuối khoảng.
    for (let i = 2; i <= 5; i++) {
      await upsert(i);
      await act(async () => vi.advanceTimersByTime(1000));
    }
    expect(reads(engine, 'decisions.status')).toBe(before + 1);
    await act(async () => vi.advanceTimersByTime(1100));
    await bar().findByRole('button', { name: 'Jev bật · 6 lần hôm nay' });
    expect(reads(engine, 'decisions.status')).toBe(before + 2);
  });

  it('AC-16-09: cửa sổ 760 px → không có mục Jev', async () => {
    setWindowWidth(760, false);
    const engine = engineWith({ decisions: { mode: 'on', shadow: false }, calls: [3] });
    await renderShellApp('vi', { engine });
    await vi.waitFor(() => expect(reads(engine, 'providers.status')).toBe(1));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(bar().queryByRole('button', { name: /Jev/ })).toBeNull();
  });

  it('F16 R7 (JA, NFR-10): ba trạng thái bằng tiếng Nhật', async () => {
    restore = withProbes();
    await renderSelected(engineWith({ decisions: { mode: 'on', shadow: false }, calls: [2] }), 'ja');
    expect(await bar().findByRole('button', { name: 'Jev オン · 今日 2 回' })).toBeTruthy();
    cleanup();
    await renderSelected(engineWith({ decisions: { mode: 'on', shadow: true } }), 'ja');
    expect(await bar().findByRole('button', { name: 'Jev シャドー' })).toBeTruthy();
    cleanup();
    await renderSelected(engineWith(), 'ja');
    expect(bar().getByRole('button', { name: 'Jev オフ' })).toBeTruthy();
  });
});
