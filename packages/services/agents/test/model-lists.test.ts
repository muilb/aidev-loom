import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '@aidev/contracts';
import { createProviderRegistry, type ListedProvider } from '@aidev/kernel';
import { claudeLike } from '@aidev/kernel/testing';
import { createModelLists, type KnownModels, type ModelStore, REREAD_MS, RETRY_MS } from '../src/model-lists.ts';

const model = (id: string): ModelInfo => ({ id, family: id, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const ids = (list: readonly ModelInfo[]) => list.map((m) => m.id);
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Provider mà lần đọc chỉ xong khi test cho phép. */
function slow(account: string | null = 'an', accountMarkCanDrift = false) {
  const reads: { done(...models: string[]): void; fail(): void }[] = [];
  const p = Object.assign(claudeLike(), {
    account,
    accountMarkCanDrift,
    fallbackModels: [model('du-phong')],
    accountMark: () => p.account,
    readModels: () => new Promise<ModelInfo[]>((ok, no) => reads.push({ done: (...m) => ok(m.map(model)), fail: () => no(new Error('offline')) })),
  }) as unknown as ListedProvider & { account: string | null };
  return { p, reads };
}

function memory(first?: { account: string; value: KnownModels }) {
  const saved = new Map(first ? [['claude', first]] : []);
  const store: ModelStore = {
    load(id, account) {
      const s = saved.get(id);
      return s && { ...s.value, mine: s.account === account };
    },
    drop: (id) => void saved.delete(id),
    save: (id, account, value) => void saved.set(id, { account, value }),
  };
  return { store, saved };
}

const known = { account: 'an', value: { readAt: 5, models: [model('cu')] } };

describe('nhớ danh sách model (F12 R6, T-16-62)', () => {
  it('có bản nhớ → trả ngay kèm ngày đọc, đọc lại đúng một lần ở phía sau rồi cất bản mới', async () => {
    const { p, reads } = slow();
    const { store, saved } = memory(known);
    const lists = createModelLists({ store, now: () => 100 });
    expect(lists.view(p)).toMatchObject({ readAt: 5, pending: false });
    expect(ids(await lists.models(p))).toEqual(['cu']);
    expect(reads).toHaveLength(1);
    reads[0]?.done('moi');
    await flush();
    expect(ids(await lists.models(p))).toEqual(['moi']);
    expect(lists.view(p).readAt).toBe(100);
    expect(saved.get('claude')).toMatchObject({ account: 'an', value: { readAt: 100 } });
    expect(reads).toHaveLength(1);
  });

  it('chưa có bản nào → view không chờ và báo đang đọc; models chờ lần đọc đầu', async () => {
    const { p, reads } = slow();
    const lists = createModelLists();
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
    const wait = lists.models(p);
    reads[0]?.done('a');
    expect(ids(await wait)).toEqual(['a']);
    expect(lists.view(p).pending).toBe(false);
  });

  it('đọc lỗi → giữ bản nhớ; chưa có thì dùng bản dự phòng, không cất; mười phút sau mới thử lại', async () => {
    const { p, reads } = slow();
    const { store, saved } = memory();
    let t = 0;
    const lists = createModelLists({ store, now: () => t });
    const wait = lists.models(p);
    reads[0]?.fail();
    expect(ids(await wait)).toEqual(['du-phong']);
    expect(lists.view(p)).toMatchObject({ readAt: null, pending: false });
    expect(saved.size).toBe(0);
    t = RETRY_MS - 1;
    lists.view(p);
    expect(reads).toHaveLength(1);
    t = RETRY_MS;
    lists.view(p);
    expect(reads).toHaveLength(2);
    reads[1]?.done('a');
    await flush();
    t += REREAD_MS;
    lists.view(p);
    reads[2]?.fail();
    await flush();
    expect(ids(await lists.models(p))).toEqual(['a']);
  });

  it('dấu tài khoản đổi (Codex tự làm mới đăng nhập) → màn vẫn hiện bản cũ và báo đang đọc; chọn agent chờ bản mới', async () => {
    const { p, reads } = slow('an-moi', true);
    const { store, saved } = memory(known);
    const lists = createModelLists({ store });
    expect(lists.view(p)).toEqual({ models: [model('cu')], readAt: 5, pending: true, error: null });
    const wait = lists.models(p);
    reads[0]?.done('moi');
    expect(ids(await wait)).toEqual(['moi']);
    expect(lists.view(p).pending).toBe(false);
    expect(saved.get('claude')?.account).toBe('an-moi');
    // Đổi trong lúc app đang mở; đọc lại bị lỗi thì vẫn giữ bản cũ, nhưng nói rõ là chưa đọc lại được.
    p.account = 'an-moi-nua';
    expect(lists.view(p)).toMatchObject({ models: [{ id: 'moi' }], pending: true });
    reads[1]?.fail();
    await flush();
    expect(ids(await lists.models(p))).toEqual(['moi']);
    expect(lists.view(p)).toMatchObject({ models: [{ id: 'moi' }], pending: false, error: 'offline' });
    expect(saved.get('claude')?.account).toBe('an-moi');
  });

  it('đọc lại được sau lần lỗi → hết báo lỗi; bản dự phòng không được coi là bản cũ', async () => {
    const { p, reads } = slow('an', true);
    let t = 0;
    const lists = createModelLists({ now: () => t });
    lists.view(p);
    reads[0]?.fail();
    await flush();
    p.account = 'an-2';
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
    reads[1]?.done('a');
    await flush();
    p.account = 'an-3';
    lists.view(p);
    reads[2]?.fail();
    await flush();
    expect(lists.view(p).error).toBe('offline');
    t = RETRY_MS;
    expect(lists.view(p)).toMatchObject({ pending: true, error: null });
    reads[3]?.done('b');
    await flush();
    expect(lists.view(p)).toMatchObject({ models: [{ id: 'b' }], pending: false, error: null });
  });

  it.each([['có nơi cất', true], ['chỉ trong bộ nhớ', false]])('dấu đổi là đổi tài khoản (Claude) → bỏ hẳn bản của người trước, %s', async (_name, kept) => {
    const { p, reads } = slow();
    const { store, saved } = memory(kept ? known : undefined);
    const lists = createModelLists(kept ? { store } : {});
    lists.view(p);
    reads[0]?.done('cua-an');
    await flush();
    p.account = 'binh';
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
    expect(saved.size).toBe(0);
    reads[1]?.fail();
    await flush();
    expect(ids(await lists.models(p))).toEqual(['du-phong']);
  });

  it.each([true, false])('đăng xuất trong lúc app mở → bản trong bộ nhớ cũng mất (dấu có thể tự đổi: %s)', async (drift) => {
    const { p, reads } = slow('an', drift);
    const lists = createModelLists();
    lists.view(p);
    reads[0]?.done('cua-an');
    await flush();
    p.account = null;
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
    reads[1]?.fail();
    await flush();
    expect(ids(await lists.models(p))).toEqual(['du-phong']);
    p.account = 'an';
    expect(lists.view(p).models).toEqual([]);
  });

  it('đăng xuất → bỏ hẳn bản cũ, kể cả ở nơi cất; chưa đăng nhập thì không cất', async () => {
    const { p, reads } = slow(null);
    const { store, saved } = memory(known);
    const lists = createModelLists({ store });
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
    expect(saved.size).toBe(0);
    reads[0]?.done('khach');
    await flush();
    expect(ids(lists.view(p).models)).toEqual(['khach']);
    expect(saved.size).toBe(0);
    p.account = 'an';
    expect(lists.view(p)).toEqual({ models: [], readAt: null, pending: true, error: null });
  });

  it('đổi tài khoản giữa lúc đọc → bỏ kết quả, không cất, không trả cho người đang chờ', async () => {
    const { p, reads } = slow();
    const { store, saved } = memory();
    const lists = createModelLists({ store });
    const wait = lists.models(p);
    p.account = 'binh';
    reads[0]?.done('cua-an');
    expect(ids(await wait)).toEqual(['du-phong']);
    expect(saved.size).toBe(0);
    expect(lists.view(p).pending).toBe(true);
    reads[1]?.done('cua-binh');
    await flush();
    expect(ids(await lists.models(p))).toEqual(['cua-binh']);
  });

  it('model không có trong bản nhớ → chờ bản đọc lại rồi mới kết luận', async () => {
    const { p, reads } = slow();
    const registry = createProviderRegistry(createModelLists({ store: memory(known).store }));
    registry.register(p);
    expect((await registry.findModel('claude', 'cu'))?.id).toBe('cu');
    const wait = registry.check('assistant', { provider: 'claude', model: 'moi' });
    await flush();
    reads[0]?.done('moi');
    expect(await wait).toMatchObject({ ok: true, model: { id: 'moi' } });
    expect(await registry.check('assistant', { provider: 'claude', model: 'cu' })).toMatchObject({ ok: false, reason: 'model_not_found' });
    expect(reads).toHaveLength(1);
  });

  it('đọc quá 15 giây → thôi chờ, kết luận theo bản đang có; lần đọc vẫn chạy tiếp', async () => {
    vi.useFakeTimers();
    try {
      const { p, reads } = slow();
      const registry = createProviderRegistry(createModelLists({ store: memory(known).store }));
      registry.register(p);
      let out: unknown;
      void registry.check('assistant', { provider: 'claude', model: 'moi' }).then((r) => (out = r));
      await vi.advanceTimersByTimeAsync(14_999);
      expect(out).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(out).toMatchObject({ ok: false, reason: 'model_not_found' });
      reads[0]?.done('moi');
      await vi.advanceTimersByTimeAsync(0);
      expect(await registry.check('assistant', { provider: 'claude', model: 'moi' })).toMatchObject({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
