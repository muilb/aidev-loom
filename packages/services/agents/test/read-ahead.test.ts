// T-16-66: app mới cài chưa nhớ danh sách model nào → vòng resolve hỏi mọi provider cùng lúc, mỗi provider một lần.
import { describe, expect, it } from 'vitest';
import type { AuthStatus, ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike } from '@aidev/kernel/testing';
import { defaultSettings } from '@aidev/service-settings';
import { createModelLists } from '../src/model-lists.ts';
import { readModelsAhead, resolveAllRoles } from '../src/resolve.ts';

const flush = () => new Promise((r) => setTimeout(r, 0));
const settings = defaultSettings(['vi-VN']);

/** Registry có bản nhớ; mỗi lần đọc model chỉ xong khi test gọi `done`. */
function kit(auth: Partial<Record<string, AuthStatus | 'hỏng'>> = {}) {
  const reads: string[] = [];
  const pending = new Map<string, () => void>();
  const registry = createProviderRegistry(createModelLists());
  for (const p of [claudeLike(), codexLike()]) {
    const { id } = p.manifest;
    const state = auth[id];
    registry.register(Object.assign(p, {
      ...(state ? { authStatus: () => (state === 'hỏng' ? Promise.reject(new Error('không đọc được')) : Promise.resolve(state)) } : {}),
      fallbackModels: [],
      accountMark: () => 'an',
      readModels: () => {
        reads.push(id);
        return new Promise<ModelInfo[]>((ok) => pending.set(id, () => void p.listModels().then((m) => ok([...m]))));
      },
    }));
  }
  return { registry, reads, done: (id: string) => pending.get(id)?.() };
}

describe('service-agents — hỏi model của các provider cùng lúc (T-16-66)', () => {
  it('chưa provider nào trả lời mà cả hai đã được hỏi; xong thì mỗi provider đúng một lần, kết quả như khi đọc lần lượt', async () => {
    const { registry, reads, done } = kit();
    const all = resolveAllRoles({ registry, settings });
    await flush();
    expect([...reads].sort()).toEqual(['claude', 'codex']);
    done('codex');
    done('claude');
    const plain = createProviderRegistry();
    for (const p of [claudeLike(), codexLike()]) plain.register(p);
    expect(await all).toEqual(await resolveAllRoles({ registry: plain, settings }));
    expect(reads).toHaveLength(2);
  });

  it('provider chưa đăng nhập, bị ràng buộc nhóm chặn, hay không nằm trong chuỗi nào → không hỏi', async () => {
    const out = kit({ codex: { state: 'missing' } });
    readModelsAhead([{ role: 'reviewer' }], { registry: out.registry, settings });
    const banned = kit();
    readModelsAhead([{ role: 'reviewer' }], { registry: banned.registry, settings, project: { overrides: {}, roles: [], restrictProviders: ['claude'], readScope: 'worktree' } });
    const own = kit();
    readModelsAhead([{ role: 'reviewer', chain: [{ provider: 'claude', model: 'opus' }] }, { role: 'khong-co' }], { registry: own.registry, settings });
    await flush();
    expect([out.reads, banned.reads, own.reads]).toEqual([['claude'], ['claude'], ['claude']]);
  });

  it('kiểm đăng nhập bị lỗi → lần hỏi trước bỏ qua, không làm hỏng việc resolve', async () => {
    const { registry, reads, done } = kit({ codex: 'hỏng' });
    readModelsAhead([{ role: 'reviewer' }], { registry, settings });
    await flush();
    expect(reads).toEqual(['claude']);
    done('claude');
    await flush();
    expect(registry.modelList('claude')?.pending).toBe(false);
  });
});
