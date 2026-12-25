// @vitest-environment jsdom
// T-16-07: tooltip Slot liệt kê session đang chờ + lý do (F16 R7, AC-01-11); engine giả đẩy snapshot khi subscribe.
import type { SessionNode, SessionTree, SlotsTopicEvent } from '@aidev/contracts';
import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine, createFakeEngine } from '../../src/dev/fake-engine.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { mergeQueued, queuedFromTree, queueReasonText } from '../../src/shell/status/queued.ts';
import { STATUS_FLUSH_MS } from '../../src/shell/status/useCoalescedTopic.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const id = (n: number) => `01JF00000000000000000000${String(n).padStart(2, '0')}`;

function node(n: number, state: SessionNode['state'], queueReason: SessionNode['queueReason'] = null, updatedAt = 1): SessionNode {
  return {
    id: id(n),
    seq: n,
    title: `Session ${n}`,
    workflowId: 'chat',
    workflowTitle: 'Chat',
    state,
    waitingFor: null,
    queueReason,
    resumable: false,
    childCount: 0,
    needsYouDescendant: false,
    pinned: false,
    archived: false,
    updatedAt,
    branch: null,
    prUrl: null,
  };
}

const tree = (roots: SessionNode[], projectRoots: SessionNode[] = []): SessionTree => ({
  chats: 0,
  loose: { roots, nextCursor: null },
  projects: projectRoots.length
    ? [{ project: { id: id(99), name: 'web-shop', path: 'C:\\w' }, health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false }, roots: projectRoots, nextCursor: null }]
    : [],
});

const slots = (running: number, queued: number): SlotsTopicEvent => ({ type: 'slots', running, maxParallel: 2, queued, providers: [] });
// Màn Sessions (C2) cũng đọc cây; chỉ đếm lần đọc của tooltip.
const treeReads = (engine: { calls: readonly { name: string }[] }) => engine.calls.filter((c) => c.name === 'session.tree').length;
const flush = () => act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS + 30)));

describe('F16 R7: dữ liệu tooltip Slot', () => {
  it('lấy session queued từ cây (gốc + con, mọi thư mục); upsert mới hơn thắng, hết queued thì bỏ', () => {
    const parent = { ...node(1, 'running'), children: [node(4, 'queued', { kind: 'fanout', running: 3, max: 3 })] };
    const base = queuedFromTree(tree([parent, node(2, 'queued', { kind: 'slots', running: 2, max: 2 })], [node(3, 'queued')]));
    expect(base.map((s) => s.seq)).toEqual([4, 2, 3]);
    const updates = new Map([
      [id(2), node(2, 'running', null, 5)],
      [id(3), node(3, 'running', null, 0)], // cũ hơn bản trong cây → bỏ qua
      [id(7), node(7, 'queued', { kind: 'exclusive_check', check: 'migration', sessionSeq: 12 }, 5)],
    ]);
    expect(mergeQueued(base, updates).map((s) => s.seq)).toEqual([3, 4, 7]);
  });

  it('NFR-10: lý do chờ có chữ VI / JA cho mọi loại', () => {
    const vi = createI18n('vi');
    const ja = createI18n('ja');
    const retryAt = Date.parse('2026-12-10T10:30:00Z');
    const reasons = [
      { kind: 'slots', running: 2, max: 2 },
      { kind: 'project_slots', running: 1, max: 1 },
      { kind: 'fanout', running: 3, max: 3 },
      { kind: 'provider', provider: 'claude', running: 2, max: 2 },
      { kind: 'exclusive_check', check: 'migration', sessionSeq: 12 },
      { kind: 'exclusive_check', check: 'migration', sessionSeq: null },
      { kind: 'rate_limited', provider: 'claude', retryAt },
      null,
    ] as const;
    for (const r of reasons) {
      const textVi = queueReasonText(vi.getFixedT('vi', 'f16'), r, 'vi');
      const textJa = queueReasonText(ja.getFixedT('ja', 'f16'), r, 'ja');
      expect(textVi).not.toMatch(/statusBar|queueReason/);
      expect(textJa).not.toMatch(/statusBar|queueReason/);
      expect(textVi).not.toBe(textJa);
    }
    expect(queueReasonText(vi.getFixedT('vi', 'f16'), reasons[0], 'vi')).toBe('chờ slot (2/2)');
  });
});

describe('AC-01-11: tooltip Slot liệt kê session đang chờ và lý do', () => {
  it('mở tooltip → đọc cây một lần, hiện "#n tiêu đề — lý do"; session hết chờ (topic sessions) → biến khỏi danh sách', async () => {
    const engine = createFakeEngine({ snapshots: { slots: () => [slots(2, 2)] } });
    engine.handle('session.tree', () =>
      tree([node(5, 'queued', { kind: 'slots', running: 2, max: 2 })], [node(6, 'queued', { kind: 'provider', provider: 'claude', running: 2, max: 2 })]),
    );
    await renderShellApp('vi', { engine });
    await flush();
    const status = within(screen.getByRole('contentinfo'));
    const button = status.getByRole('button', { name: '▶ 2/2 chạy · 2 chờ' });
    const before = treeReads(engine);

    act(() => button.focus());
    const tip = await screen.findByRole('tooltip');
    expect(await within(tip).findByText('#5 Session 5 — chờ slot (2/2)')).toBeTruthy();
    expect(within(tip).getByText('#6 Session 6 — chờ claude (2/2)')).toBeTruthy();
    expect(treeReads(engine)).toBe(before + 1);

    engine.emit('sessions', [{ type: 'session_upsert', projectId: null, parentId: null, node: node(5, 'running', null, 9) }]);
    await flush();
    expect(within(screen.getByRole('tooltip')).queryByText(/#5 Session 5/)).toBeNull();
    expect(within(screen.getByRole('tooltip')).getByText('#6 Session 6 — chờ claude (2/2)')).toBeTruthy();
  });

  it('không có session chờ → tooltip chỉ có mô tả, không đọc cây', async () => {
    const engine = createFakeEngine({ snapshots: { slots: () => [slots(1, 0)] } });
    await renderShellApp('vi', { engine });
    await flush();
    const before = treeReads(engine);
    act(() => within(screen.getByRole('contentinfo')).getByRole('button', { name: '▶ 1/2 chạy · 0 chờ' }).focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Slot đang dùng — mở Sessions, lọc Đang chạy');
    expect(treeReads(engine)).toBe(before);
  });
});

describe('F16 R7: engine giả đẩy snapshot slots / approvals khi subscribe (như engine-host)', () => {
  it('subscriber mới nhận ngay trạng thái hiện tại; subscriber cũ không nhận lại', async () => {
    const engine = createFakeEngine({ snapshots: { slots: () => [slots(1, 3)] } });
    const a: unknown[] = [];
    const b: unknown[] = [];
    engine.subscribe('slots', (e) => a.push(...e));
    await Promise.resolve();
    engine.subscribe('slots', (e) => b.push(...e));
    await Promise.resolve();
    expect(a).toEqual([slots(1, 3)]);
    expect(b).toEqual([slots(1, 3)]);
    const off = engine.subscribe('approvals', (e) => a.push(...e));
    off();
    await Promise.resolve();
    expect(a).toHaveLength(1);
  });

  it('createDevEngine: thanh trạng thái hiện Slot + Cần bạn thật thay vì "—"', async () => {
    await renderShellApp('vi', { engine: createDevEngine() });
    const status = within(screen.getByRole('contentinfo'));
    expect(await status.findByText('▶ 0/2 chạy · 0 chờ')).toBeTruthy();
  });
});
