// T-16-61 trên engine thật + git thật: các lệnh một tab gọi lúc mở hỏi git bao nhiêu lần. Trên Windows mỗi lần chạy git mất vài chục ms, nên con số
// này quyết định trang mở nhanh hay chậm. Cần thêm lệnh thật thì nâng số, không để một câu hỏi lặp lại.
import { describe, expect, it } from 'vitest';
import { boot, commit, git } from './project-engine.ts';

async function setup() {
  const e = await boot();
  const ask = async (...calls: [string, object][]) => {
    const ran: string[] = (e.hook.ran = []);
    const out = await Promise.all(calls.map(([name, input]) => e.ok<unknown>('query', name, input)));
    return { ran: [...ran], text: JSON.stringify(out) };
  };
  const { projectId } = e;
  const config: [string, object] = ['project.config', { projectId }];
  const resolve: [string, object] = ['agents.resolve', { projectId }];
  const health: [string, object] = ['projects.health', {}];
  for (const c of [config, resolve, health]) await ask(c); // Object đã kiểm một lần.
  return { e, ask, config, resolve, health };
}

const twice = (ran: readonly string[]) => ran.filter((c, i) => ran.indexOf(c) !== i);

describe('số lần gọi git của lệnh chỉ đọc (T-16-61)', () => {
  // `projects.health` đọc nơi lấy về và nơi đẩy lên của `origin` (hai lần gọi) để biết có cần hỏi xác nhận địa chỉ không (F10 R5).
  it('từng lệnh, rồi cả ba cùng lúc: không câu nào hỏi hai lần', async () => {
    const { ask, config, resolve, health } = await setup();
    for (const [name, most, calls] of [['project.config', 4, [config]], ['agents.resolve', 1, [resolve]], ['projects.health', 4, [health]], ['cùng lúc', 7, [config, resolve, health]]] as const) {
      const { ran } = await ask(...calls);
      expect(twice(ran), name).toEqual([]);
      expect(ran.length, `${name}: ${ran.join(', ')}`).toBeLessThanOrEqual(most);
    }
  }, 90_000);

  it('`roles.list` ở Settings: không vai trò cấp app thì không hỏi git; có thì một lần mỗi project', async () => {
    const { e, ask } = await setup();
    expect((await ask(['roles.list', {}])).ran).toEqual([]);
    await e.ok('command', 'role.save', { id: 'tester', base: 'planner', label: 'Tester' });
    await ask(['roles.list', {}]); // Object đã kiểm một lần.
    const { ran } = await ask(['roles.list', {}]);
    expect(ran, ran.join(', ')).toHaveLength(1);
  }, 90_000);

  it('đổi commit của nhóm và đổi file cấu hình ngoài app: lần mở sau thấy bản mới', async () => {
    const { e, ask, config } = await setup();
    const sha = commit(e.repo, { '.aidev/guards.yaml': 'schema: aidev/guards@1\nguards: []\n' });
    git(e.repo, 'push', '-q', 'origin', 'main');
    expect((await ask(config)).text).toContain(sha);
    git(e.repo, 'update-ref', 'refs/remotes/origin/main', e.first);
    const back = (await ask(config)).text;
    expect(back).toContain(e.first);
    expect(back).not.toContain(sha);
  }, 90_000);
});
