// @vitest-environment jsdom
// T-16-07: thanh trạng thái Phase 1 (F16 R7, R8).
import { DEFAULT_PROJECT_SETTINGS, type ProviderStatus, type SlotsTopicEvent } from '@aidev/contracts';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { createFakeEngine, type FakeEngine } from '../../src/dev/fake-engine.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenTarget, useShell, useShortcutCommand, type ShellApi } from '../../src/shell/context.tsx';
import { hasRateLimit, rateLimited, relativeAgo } from '../../src/shell/status/format.ts';
import { CMD_SESSIONS_SHOW_RUNNING } from '../../src/shell/status/StatusBar.tsx';
import { STATUS_FLUSH_MS } from '../../src/shell/status/useCoalescedTopic.ts';
import { installDomStubs, renderShellApp, setWindowWidth } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const P1 = '01JF0000000000000000000001';
const NOW = Date.parse('2026-12-10T10:00:00.000Z');

function provider(id: string, state: ProviderStatus['auth']['state'], rateLimitedUntil: number | null = null): ProviderStatus {
  return {
    manifest: {
      id,
      displayName: id,
      roles: ['implementer'],
      capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: false, maxTurns: true, isolationLevels: ['A'] },
      auth: { methods: ['cli-login'], envKeys: [], loginHintKey: 'provider.claude.loginHint' },
    },
    sdkVersion: null,
    auth: { state },
    models: [],
    modelsError: null,
    turns: { running: 0, waiting: 0, maxConcurrent: 2 },
    rateLimitedUntil,
    rateLimited24h: 0,
  };
}

const slotsEvent = (running: number, queued: number, rateLimitedUntil: number | null = null): SlotsTopicEvent => ({
  type: 'slots',
  running,
  maxParallel: 2,
  queued,
  providers: [{ provider: 'claude', running, waiting: queued, max: 2, rateLimitedUntil }],
});

function engineWithStatus(opts: { lastFetchAt?: number | null; fetchStale?: boolean } = {}): FakeEngine {
  const engine = createFakeEngine();
  engine.handle('providers.status', () => ({ items: [provider('claude', 'ok'), provider('codex', 'missing')] }));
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
          lastFetchAt: opts.lastFetchAt === undefined ? NOW - 2 * 60_000 : opts.lastFetchAt,
          identity: null,
          trust: { state: 'trusted' },
          health: { trustRequired: false, requiresUpdate: false, fetchStale: opts.fetchStale ?? false, identityMissing: false, teamConfigDiffers: false },
          settings: DEFAULT_PROJECT_SETTINGS,
        },
        running: 0,
        waiting: 0,
      },
    ],
  }));
  return engine;
}

const bar = () => within(screen.getByRole('contentinfo'));
const activeIcon = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('aria-label');

describe('format (F16 R7)', () => {
  it('429: ưu tiên topic slots, chỉ provider còn hạn, làm tròn lên giây', () => {
    const until = NOW + 39_200;
    expect(rateLimited(slotsEvent(1, 0, until), [provider('codex', 'ok', NOW - 1)], NOW)).toEqual([{ provider: 'claude', seconds: 40 }]);
    expect(rateLimited(null, [provider('claude', 'ok', null)], NOW)).toEqual([]);
    expect(hasRateLimit(null, [provider('claude', 'ok', until)])).toBe(true);
  });

  it('thời gian tương đối theo ngôn ngữ (NFR-10)', () => {
    const iso = NOW - 2 * 60_000;
    expect(relativeAgo(iso, NOW, 'vi')).toMatch(/2 phút trước/);
    expect(relativeAgo(iso, NOW, 'ja')).toMatch(/2 分前/);
    expect(relativeAgo(NOW - 3 * 3_600_000, NOW, 'vi')).toMatch(/3 giờ trước/);
  });
});

describe('Thanh trạng thái Phase 1 (F16 R7)', () => {
  it('hiện Slot, Provider, Jev tắt, Mức A, project đang chọn kèm ⚠', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const engine = engineWithStatus();
    await renderShellApp('vi', { engine });
    expect(await bar().findByRole('button', { name: 'claude ok' })).toBeTruthy();
    expect(bar().getByRole('button', { name: 'codex chưa đăng nhập' })).toBeTruthy();
    expect(bar().getByText('▶ —')).toBeTruthy();
    expect(bar().getByText('Jev tắt')).toBeTruthy();
    expect(await bar().findByText('Mức A')).toBeTruthy();
    expect(bar().getByText('Chưa chọn project')).toBeTruthy();
    await act(async () => engine.emit('slots', [slotsEvent(2, 3)]));
    await act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS + 20)));
    expect(bar().getByText('▶ 2/2 chạy · 3 chờ')).toBeTruthy();
  });

  it('T-08-21, F16 R7: ⚠ ở Mức cô lập chỉ khi engine dừng tiến trình bằng cách dự phòng', async () => {
    for (const treeKill of [undefined, 'job-object', 'taskkill'] as const) {
      const engine = engineWithStatus();
      engine.handle('isolation.status', () => ({ level: 'A', supported: ['A'], sensitive: [], protectedPaths: [], ...(treeKill ? { treeKill } : {}) }));
      await renderShellApp('vi', { engine });
      const item = (await bar().findByText(/^Mức A/)).closest('button');
      expect(item?.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null).toBe(treeKill === 'taskkill' ? 'Dừng tiến trình bằng cách dự phòng' : null);
      expect(item?.title).toContain(treeKill === 'taskkill' ? 'có thể sót tiến trình con' : 'Mức cô lập');
      cleanup();
    }
  });

  it('R8: gộp cập nhật slots tối đa 10 lần/giây, giữ giá trị mới nhất', async () => {
    const engine = engineWithStatus();
    await renderShellApp('vi', { engine });
    await bar().findByText('▶ —');
    await act(async () => {
      for (let i = 0; i < 30; i++) engine.emit('slots', [slotsEvent(i % 3, i)]);
    });
    // Chưa tới hạn gộp đầu tiên? Lần flush đầu chạy ngay (≤ 1 lần), các event sau dồn lại.
    await act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS * 2 + 20)));
    expect(bar().getByText('▶ 2/2 chạy · 29 chờ')).toBeTruthy();
    expect(engine.subscriberCount('slots')).toBe(1);
  });

  it('bấm từng mục mở đúng nơi', async () => {
    const engine = engineWithStatus();
    const seen: string[] = [];
    const sessions = getScreen('sessions');
    const original = sessions.component;
    (sessions as { component: unknown }).component = function Probe() {
      useShortcutCommand(CMD_SESSIONS_SHOW_RUNNING, () => seen.push('running'));
      return null;
    };
    try {
      await renderShellApp('vi', { engine });
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Settings' }));
      await user.click(await bar().findByText('codex chưa đăng nhập'));
      expect(activeIcon()).toBe('Settings');
      await user.click(screen.getByRole('button', { name: 'Audit' }));
      await user.click(bar().getByText('Jev tắt'));
      expect(activeIcon()).toBe('Settings');
      await user.click(bar().getByText('▶ —'));
      expect(activeIcon()).toBe('Sessions');
      expect(seen).toEqual(['running']);
      await user.click(bar().getByText('Chưa chọn project'));
      expect(activeIcon()).toBe('Projects');
    } finally {
      (sessions as { component: unknown }).component = original;
    }
  });

  it('project đang chọn: tên · branch · thời gian fetch, ⚠ khi có badge; JA', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const engine = engineWithStatus({ fetchStale: true });
    const sessions = getScreen('sessions');
    const original = sessions.component;
    (sessions as { component: unknown }).component = function Probe() {
      const shell = useShell();
      return (
        <button type="button" onClick={() => shell.selectProject(P1)}>
          select-P1
        </button>
      );
    };
    try {
      await renderShellApp('ja', { engine });
      const user = userEvent.setup();
      await bar().findByRole('button', { name: 'claude OK' });
      expect(bar().getByRole('button', { name: 'codex 未ログイン' })).toBeTruthy();
      expect(bar().getByText('Jev オフ')).toBeTruthy();
      expect(await bar().findByText('レベル A')).toBeTruthy();
      await user.click(await screen.findByRole('button', { name: 'select-P1' }));
      const item = await bar().findByRole('button', { name: /web-shop/ });
      expect(item.textContent).toBe('web-shop · origin/main 2 分前 ⚠');
      expect(within(item).getByRole('img', { name: '要確認のプロジェクト' })).toBeTruthy();
      await user.click(item);
      expect(activeIcon()).toBe('プロジェクト');
    } finally {
      (sessions as { component: unknown }).component = original;
    }
  });
});

describe('AC-16-05 (UI): mỗi provider một mục bấm riêng', () => {
  let shell: ShellApi;
  const ran = vi.fn();
  function SettingsProbe() {
    shell = useShell();
    useScreenTarget('provider', 'claude', () => ran('claude'));
    useScreenTarget('provider', 'codex', () => ran('codex'));
    return null;
  }
  const settings = getScreen('settings') as { component: unknown };
  const original = settings.component;
  beforeEach(() => {
    ran.mockClear();
    settings.component = SettingsProbe;
  });
  afterEach(() => {
    settings.component = original;
    setWindowWidth(1280, false);
    delete (globalThis as { aidev?: unknown }).aidev;
  });

  it('AC-16-05: bấm `codex chưa đăng nhập` → Settings › Agent kèm đích đúng provider; bấm lại thì tới lại; dùng được bằng bàn phím', async () => {
    await renderShellApp('vi', { engine: engineWithStatus() });
    const user = userEvent.setup();
    const codex = await bar().findByRole('button', { name: 'codex chưa đăng nhập' });
    await user.click(codex);
    await vi.waitFor(() => expect(ran.mock.calls).toEqual([['codex']]));
    expect(shell.activeScreen).toBe('settings');
    expect(shell.state.locations.settings).toBe('agent');
    await user.click(codex);
    expect(ran.mock.calls).toEqual([['codex'], ['codex']]);
    bar().getByRole('button', { name: 'claude ok' }).focus();
    await user.keyboard('{Enter}');
    expect(ran.mock.calls.at(-1)).toEqual(['claude']);
  });

  it('F16 R15: cửa sổ < 800 px không có mục provider', async () => {
    setWindowWidth(760, false);
    const engine = engineWithStatus();
    await renderShellApp('vi', { engine });
    await vi.waitFor(() => expect(engine.calls.some((c) => c.name === 'providers.status')).toBe(true));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(bar().getAllByRole('button').map((b) => b.textContent)).toEqual(['▶ —', 'Cần bạn 0']);
  });

  it('F16 R12: cửa sổ phụ → mở Settings › Agent ở cửa sổ chính, kèm đích provider (T-16-33)', async () => {
    const focusMain = vi.fn();
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain, onNavigate: () => () => {} } };
    render(<App engine={engineWithStatus()} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: null }} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'codex chưa đăng nhập' }));
    expect(focusMain.mock.calls).toEqual([[{ screen: 'settings', location: 'agent', target: { kind: 'provider', id: 'codex' } }]]);
  });
});
