// T-10-19 trên engine thật + git thật: một lần `session.create` không hỏi git cùng một câu nhiều lần, mà vẫn thấy đúng bản mới
// nhất sau mỗi lần fetch và không lẫn giữa các lần tạo (F10 R1, R1c; F12 R2b; INV-21).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { boot, commit, git } from './project-engine.ts';

const NEED = { '.aidev/project.yaml': 'schema: aidev/project@1\nrequires: ">=99.0.0"\n' };
const refReads = (ran: readonly string[]) => ran.filter((c) => c.startsWith('for-each-ref --format=%(refname)%00'));

describe('session.create: số lệnh git (T-10-19)', () => {
  it('chat đọc ref một lần; workflow có worktree đọc một lần trước và một lần sau fetch; không lệnh nào lặp ngoài hai lần đó', async () => {
    const e = await boot();
    const count = async (workflowId: string) => {
      const ran: string[] = (e.hook.ran = []);
      const id = await e.create(workflowId);
      const mine = [...ran];
      await e.cancel(id);
      return mine;
    };
    const chat = await count('chat');
    expect(refReads(chat)).toHaveLength(1);
    // Trước T-10-19: 78. Có thêm lệnh thật sự cần thì nâng số này, không để một câu hỏi lặp lại.
    expect(chat.length).toBeLessThanOrEqual(5);
    e.hook.skew += 61_000;
    const tree = await count('demo');
    expect(tree.filter((c) => c.startsWith('fetch '))).toHaveLength(1);
    // T-10-47: hỏi remote về branch chiếm chỗ đúng một lần; chat không cần nên không hỏi.
    const asked = (ran: readonly string[]) => ran.filter((c) => c.startsWith('ls-remote --heads origin refs/heads/aidev '));
    expect([asked(chat).length, asked(tree).length]).toEqual([0, 1]);
    expect(refReads(tree)).toHaveLength(2);
    // Trước T-10-19: khoảng 60.
    expect(tree.length).toBeLessThanOrEqual(20);
  }, 90_000);

  it('đồng đội đẩy ràng buộc mới: lần tạo đọc ref cũ trước khi fetch vẫn bị cổng chặn theo bản vừa fetch', async () => {
    const e = await boot();
    await e.create('demo');
    e.push(NEED);
    expect(await e.blocked('demo')).toMatchObject({ reason: 'requires_unmet' });
  }, 90_000);

  it('T-12-69: đang hỏi ngầm branch mặc định mà app tắt → lệnh git được báo dừng, không ghi gì', async () => {
    const e = await boot();
    const { db } = e.engine().services;
    db.prepare("UPDATE projects SET settings_json = json_set(settings_json, '$.baseUnconfirmed', json('true'))").run();
    const asked: boolean[] = [];
    let stopped = (): void => undefined;
    const done = new Promise<void>((ok) => (stopped = ok));
    e.hook.run = async (args, signal) => {
      if (!args.join(' ').startsWith('ls-remote --symref')) return;
      asked.push(signal?.aborted ?? true);
      await new Promise<void>((ok) => signal?.addEventListener('abort', () => ok()));
      asked.push(signal?.aborted ?? false);
      stopped();
    };
    await e.create('demo');
    await expect.poll(() => asked, { message: 'session tạo xong mà không chờ câu trả lời' }).toEqual([false]);
    e.engine().close();
    await done;
    expect(asked).toEqual([false, true]);
    expect(e.errors).toEqual([]);
  }, 90_000);

  it('origin/main đổi giữa hai lần tạo (dev tự fetch ở terminal): lần sau đọc bản mới, không dùng lại của lần trước', async () => {
    const e = await boot();
    await e.create('chat');
    e.push(NEED);
    git(e.repo, 'fetch', '-q', 'origin');
    expect(await e.blocked('chat')).toMatchObject({ reason: 'requires_unmet' });
  }, 90_000);

  it('hai project tạo cùng lúc: mỗi bên bị chặn hay không theo repo của mình', async () => {
    const e = await boot();
    const repo = path.join(path.dirname(e.repo), 'khác');
    git(path.dirname(e.repo), 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'Dev');
    git(repo, 'config', 'user.email', 'dev@example.invalid');
    commit(repo, { 'b.txt': '1', ...NEED });
    const other = (await e.ok<{ project: { id: string } }>('command', 'project.register', { path: repo })).project.id;
    const make = (projectId: string) => e.send('command', 'session.create', { workflowId: 'chat', projectId });
    const all = await Promise.all([make(e.projectId), make(other), make(e.projectId), make(other)]);
    expect(all.map((r) => (r.ok ? 'tạo được' : r.error?.reason))).toEqual(['tạo được', 'requires_unmet', 'tạo được', 'requires_unmet']);
  }, 90_000);
});
