// Dọn đính kèm theo session (F18 R19, F13 R9; AC-18-15; T-18-12). File và dòng của đính kèm do cổng giả giữ.
import { describe, expect, it } from 'vitest';
import { type CleanupItems, type CleanupPorts, createCleaner, scanCleanup } from '../src/index.ts';
import { DAY, kind, NOW, type SessionSeed, setup } from './helpers/cleanup.ts';

const CTX = () => ({ jobId: 'job', signal: new AbortController().signal, progress: () => {} });

function make(sizes: Record<string, number> = {}) {
  const t = setup();
  const kept = new Map<string, number>();
  const broken = new Set<string>();
  const onDelete = { run: () => {} };
  const log: string[] = [];
  const errors: unknown[] = [];
  const provider = {
    sessionFilesSize: (ids: readonly string[]) => Promise.resolve({ bytes: ids.reduce((n, i) => n + (sizes[i] ?? 0), 0) }),
    deleteSessionFiles: ([sdk = '']: readonly string[]) => {
      log.push(`xoá phiên ${sdk}`);
      if (broken.has(sdk)) return Promise.reject(new Error('EBUSY'));
      sizes[sdk] = 0;
      onDelete.run();
      return Promise.resolve({ deleted: 1 });
    },
  };
  const ports: CleanupPorts = {
    home: t.home, onError: (e) => errors.push(e), providers: { get: () => provider },
    attachments: { kept: () => [...kept].map(([sessionId, bytes]) => ({ sessionId, bytes })), clean: (s) => void (log.push(`xoá đính kèm ${s}`), kept.delete(s)) },
  };
  t.e.db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('chat', '{"workflow":{"id":"chat"}}', 0)`).run();
  const add = (o: SessionSeed & { chat?: boolean; archivedDaysAgo?: number } = {}) => {
    const s = t.add({ endedDaysAgo: 31, ...o });
    if (o.chat) t.e.db.prepare("UPDATE sessions SET workflow_snapshot = 'chat', archived = ?, archived_at = ? WHERE id = ?").run(o.archivedDaysAgo === undefined ? 0 : 1, o.archivedDaysAgo === undefined ? null : NOW - o.archivedDaysAgo * DAY, s);
    kept.set(s, 100);
    return s;
  };
  const scan = () => scanCleanup(t.e.services, ports);
  const due = async () => (await scan()).items.attachments.map((a) => a.sessionId);
  // Loại `sdk_session` chạy trước; `only: { sdkSessions: [] }` để file phiên chỉ bị xoá ở bước dọn đính kèm.
  const run = async (between = () => {}, only: Partial<CleanupItems> = {}) => {
    const { items } = await scan();
    between();
    return kind(await createCleaner(t.e.services, ports).run({ ...items, ...only }, 'user', CTX()) as never, 'attachments');
  };
  const events = () => t.e.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'data_cleanup'").all<{ p: string }>().map((r) => JSON.parse(r.p) as { kind: string });
  return { ...t, add, due, run, scan, kept, broken, onDelete, log, errors, events };
}

describe('danh sách dọn', () => {
  it('AC-18-15: kết thúc 31 ngày thì vào; 29 ngày, ghim, còn chạy tiếp được, chưa kết thúc, chat chưa lưu trữ thì không', async () => {
    const t = make();
    const old = t.add();
    const chat = t.add({ chat: true, archivedDaysAgo: 31 });
    t.add({ endedDaysAgo: 29 });
    t.add({ pinned: true });
    t.add({ state: 'failed', resumable: true });
    t.add({ state: 'waiting', endedDaysAgo: null });
    t.add({ chat: true });
    expect(await t.due()).toEqual([old, chat]);
    expect(kind(await t.scan(), 'attachments')).toEqual({ kind: 'attachments', items: 2, bytes: 200 });
  });

  it('F18 R19: chat kết thúc 40 ngày trước, lưu trữ hôm nay hoặc 29 ngày trước thì chưa vào danh sách; 31 ngày trước thì vào', async () => {
    const t = make();
    t.add({ chat: true, endedDaysAgo: 40, archivedDaysAgo: 0 });
    t.add({ chat: true, endedDaysAgo: 40, archivedDaysAgo: 29 });
    const old = t.add({ chat: true, endedDaysAgo: 40, archivedDaysAgo: 31 });
    expect(await t.due()).toEqual([old]);
  });

  it('số ngày theo cài đặt; cài đặt lưu trước F18 không có mục này thì vẫn là 30', async () => {
    const t = make();
    const [ten, old] = [t.add({ endedDaysAgo: 10 }), t.add()];
    t.retention(90, false);
    expect(await t.due()).toEqual([old]);
    t.e.db.prepare("UPDATE settings SET value_json = ? WHERE key = 'retention'").run(JSON.stringify({ purgeTranscripts: { enabled: false, days: 90 }, attachments: { days: 9 } }));
    expect(await t.due()).toEqual([ten, old]);
  });
});

describe('dọn', () => {
  it('AC-18-15: file phiên của SDK mất trước, rồi tới đính kèm; ghi event', async () => {
    const t = make({ u1: 50, u2: 60 });
    const s = t.add({ turns: [{ sdk: 'u1' }, { sdk: 'u2' }] });
    expect(await t.run()).toEqual({ kind: 'attachments', items: 1, bytes: 100, skipped: 0 });
    expect(t.log).toEqual(['xoá phiên u1', 'xoá phiên u2', `xoá đính kèm ${s}`]);
    expect(t.events().at(-1)).toEqual({ kind: 'attachments', items: 1, bytes: 100 });
  });

  it('AC-18-15: file phiên không xoá được → báo chưa xong, giữ đính kèm để lần sau dọn tiếp; session khác vẫn dọn', async () => {
    const t = make({ u1: 50, u2: 60 });
    const [stuck, ok] = [t.add({ turns: [{ sdk: 'u1' }] }), t.add({ turns: [{ sdk: 'u2' }] })];
    t.broken.add('u1');
    expect(await t.run()).toEqual({ kind: 'attachments', items: 1, bytes: 100, skipped: 1, failed: 1 });
    expect([...t.kept.keys()]).toEqual([stuck]);
    expect(t.log).toContain(`xoá đính kèm ${ok}`);
    t.broken.clear();
    expect(await t.run()).toMatchObject({ items: 1, skipped: 0 });
  });

  it('session được ghim trong lúc đang xoá file phiên → giữ đính kèm', async () => {
    const t = make({ u1: 50 });
    const s = t.add({ turns: [{ sdk: 'u1' }] });
    t.onDelete.run = () => void t.e.db.prepare('UPDATE sessions SET pinned = 1 WHERE id = ?').run(s);
    expect(await t.run(() => {}, { sdkSessions: [] })).toEqual({ kind: 'attachments', items: 0, bytes: 0, skipped: 1 });
    expect(t.log).toEqual(['xoá phiên u1']);
  });

  it('phiên SDK còn một session khác đang cần → chưa xong, không xoá phiên đó', async () => {
    const t = make({ u1: 50 });
    t.add({ turns: [{ sdk: 'u1' }] });
    t.add({ pinned: true, turns: [{ sdk: 'u1' }] });
    expect(await t.run()).toMatchObject({ items: 0, failed: 1 });
    expect(t.log).toEqual([]);
  });

  it('session được ghim, hay chat được bỏ lưu trữ, sau khi xem trước → bỏ qua, không tính là lỗi', async () => {
    const t = make({ u1: 50 });
    const [s, chat] = [t.add(), t.add({ chat: true, archivedDaysAgo: 31 })];
    expect(await t.run(() => {
      t.e.db.prepare('UPDATE sessions SET pinned = 1 WHERE id = ?').run(s);
      t.e.db.prepare('UPDATE sessions SET archived = 0 WHERE id = ?').run(chat);
    })).toEqual({ kind: 'attachments', items: 0, bytes: 0, skipped: 2 });
    expect([t.log, t.errors]).toEqual([[], []]);
  });
});
