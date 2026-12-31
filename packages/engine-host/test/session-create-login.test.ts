// T-10-20 trên engine thật + git thật: login `gh` cho tên branch (F10 R1) được hỏi từ lúc xem trước, `session.create` dùng lại.
import type { ProcessResult } from '@aidev/contracts';
import type { GhClient } from '@aidev/adapter-git';
import { describe, expect, it } from 'vitest';
import { boot, FIX } from './project-engine.ts';

/** Engine với `gh` giả; `asked` = số lần hỏi login. */
async function bootWithGh() {
  const ctl: { login: string | null; asked: number; hold?: Promise<void> } = { login: 'Dev_A', asked: 0 };
  const gh: GhClient = {
    async run(_cwd, args) {
      if (args[0] === 'api') {
        ctl.asked++;
        await ctl.hold;
      }
      return { outcome: 'exited', exitCode: ctl.login === null ? 1 : 0, stdout: `${ctl.login ?? ''}\n`, stderr: '', truncated: false, durationMs: 1 } as ProcessResult;
    },
  };
  const e = await boot(FIX, { gh });
  const userOf = (id: string) => (JSON.parse(e.engine().services.db.prepare('SELECT workspace_pin_json AS p FROM sessions WHERE id = ?').get<{ p: string }>(id)?.p ?? '{}') as { user?: string }).user;
  return { ...e, ctl, userOf };
}

describe('session.create: login `gh` cho tên branch (T-10-20)', () => {
  it('xem trước workflow có worktree là hỏi trước; các lần tạo sau đó, kể cả cùng lúc, không hỏi lại', async () => {
    const e = await bootWithGh();
    await e.preview('chat');
    expect(e.ctl.asked).toBe(0);
    await e.preview('demo');
    await e.preview('demo');
    expect(e.ctl.asked).toBe(1);
    const ids = [await e.create('demo'), ...(await Promise.all([e.create('demo'), e.create('demo')]))];
    expect(ids.map(e.userOf)).toEqual(['dev-a', 'dev-a', 'dev-a']);
    expect(e.ctl.asked).toBe(1);
  }, 90_000);

  it('chưa đăng nhập → tên từ user.email; đăng nhập được thì lần tạo sau dùng login', async () => {
    const e = await bootWithGh();
    e.ctl.login = null;
    await e.preview('demo');
    expect(e.userOf(await e.create('demo'))).toBe('dev');
    e.ctl.login = 'Dev_A';
    expect(e.userOf(await e.create('demo'))).toBe('dev-a');
  }, 90_000);

  it('project đã đặt namespace → dùng giá trị đó, không hỏi `gh`', async () => {
    const e = await bootWithGh();
    await e.ok('command', 'project.update', { projectId: e.projectId, settings: { namespace: 'mui' } });
    await e.preview('demo');
    expect(e.userOf(await e.create('demo'))).toBe('mui');
    expect(e.ctl.asked).toBe(0);
  }, 90_000);

  it('T-16-66: xem trước không chờ `gh` trả lời; mở lại app thì lần tạo đầu có tên ngay dù `gh` chưa trả lời', async () => {
    const e = await bootWithGh();
    let answer = (): void => {};
    e.ctl.hold = new Promise<void>((r) => (answer = r));
    expect((await e.preview('demo')).steps).toHaveLength(1);
    expect(e.ctl.asked).toBe(1);
    answer();
    expect(e.userOf(await e.create('demo'))).toBe('dev-a');
    e.restart();
    e.ctl.hold = new Promise<void>((r) => (answer = r));
    expect(e.userOf(await e.create('demo'))).toBe('dev-a');
    expect(e.ctl.asked).toBe(2);
    answer();
  }, 90_000);
});
