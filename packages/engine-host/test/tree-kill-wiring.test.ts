// T-08-19 (ADR-006): engine ghi log khi phải dừng tiến trình bằng cách dự phòng, và chờ dọn xong cây tiến trình rồi mới đóng.
import type { TreeKillFallback } from '@aidev/adapter-process';
import { runtimeOf } from '@aidev/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempHome } from './helpers.ts';

const mocks = vi.hoisted(() => ({ finishTreeKills: vi.fn(() => true), onTreeKillFallback: vi.fn(), unsubscribe: vi.fn(), treeKillFallback: vi.fn((): TreeKillFallback | null => null) }));
vi.mock('@aidev/adapter-process', async (original) => ({
  ...(await original<object>()), finishTreeKills: mocks.finishTreeKills, onTreeKillFallback: mocks.onTreeKillFallback, treeKillFallback: mocks.treeKillFallback,
}));

const { startEngine } = await import('../src/index.ts');

function boot() {
  const errors: string[] = [];
  const engine = startEngine({ aidevHome: tempHome(), keyring: null, dbFile: ':memory:', onError: (e) => errors.push(String(e)) });
  return { engine, errors };
}

describe('T-08-19: engine nối cách dừng tiến trình dự phòng', () => {
  beforeEach(() => mocks.onTreeKillFallback.mockReturnValue(mocks.unsubscribe));
  afterEach(() => vi.clearAllMocks());

  it('T-08-19: có báo dự phòng → ghi một dòng log nêu lý do; đóng engine thì thôi nghe', () => {
    const { engine, errors } = boot();
    expect(errors).toEqual([]);
    const report = mocks.onTreeKillFallback.mock.calls[0]?.[0] as (f: TreeKillFallback) => void;
    report({ reason: 'koffi_unavailable', message: 'bị chặn' });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('koffi_unavailable: bị chặn');
    expect(errors[0]).toContain('taskkill');
    engine.close();
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('T-08-19, AC-16-14: đóng engine → huỷ lượt đang chạy trước, rồi chờ dọn tiến trình đúng một lần', () => {
    const { engine, errors } = boot();
    const order: string[] = [];
    runtimeOf(engine.services)?.onClose(() => void order.push('huỷ lượt'));
    mocks.finishTreeKills.mockImplementationOnce(() => (order.push('chờ dọn'), true));
    engine.close();
    expect(order).toEqual(['huỷ lượt', 'chờ dọn']);
    expect(errors).toEqual([]);
  });

  it.runIf(process.platform === 'win32')('T-08-21, F12 R10: isolation.status nói engine đang dừng tiến trình bằng cách nào', async () => {
    const { engine } = boot();
    const ask = () => engine.dispatch({ apiVersion: 1, id: 'i', kind: 'query', name: 'isolation.status', input: {} });
    expect(await ask()).toMatchObject({ ok: true, output: { level: 'A', treeKill: 'job-object' } });
    mocks.treeKillFallback.mockReturnValueOnce({ reason: 'koffi_unavailable', message: 'x' });
    expect(await ask()).toMatchObject({ ok: true, output: { level: 'A', treeKill: 'taskkill' } });
    engine.close();
  });

  it('T-08-19: quá hạn chờ → ghi log là có thể còn tiến trình sót, engine vẫn đóng', () => {
    const { engine, errors } = boot();
    mocks.finishTreeKills.mockReturnValueOnce(false);
    engine.close();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('chưa dọn xong tiến trình con');
  });
});
