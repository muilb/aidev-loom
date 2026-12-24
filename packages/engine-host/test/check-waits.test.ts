// T-08-17: ai đang chờ khoá `exclusive` của check nào (F08 R2b, 02 §6.1). Kịch bản hai session thật ở `check-scenarios.test.ts`.
import { describe, expect, it } from 'vitest';
import { exclusiveWaits } from '../src/check-waits.ts';

const ids: Record<number, string> = { 1: 's1', 2: 's2', 3: 's3' };
const boot = () => {
  const { locks, waits } = exclusiveWaits((seq) => ids[seq]);
  const changes: string[] = [];
  waits.watch((id) => changes.push(`${id}:${JSON.stringify(waits.reason(id))}`));
  const acquire = (sessionSeq: number, check: string, o?: Parameters<typeof locks.acquire>[3]) => locks.acquire('p', 'db', { sessionSeq, check }, o);
  return { locks, waits, changes, acquire };
};
const reason = (check: string, sessionSeq: number | null) => ({ kind: 'exclusive_check', check, sessionSeq });

describe('exclusiveWaits (T-08-17)', () => {
  it('F08 R2b: có khoá ngay → không có lý do; phải chờ → check và số session đang giữ; người giữ đổi → đổi theo; được khoá → hết', async () => {
    const { waits, changes, acquire } = boot();
    const first = await acquire(1, 'e2e');
    expect(changes).toEqual([]);
    const second = acquire(2, 'migrate');
    const third = acquire(3, 'e2e');
    expect([waits.reason('s1'), waits.reason('s2'), waits.reason('s3')]).toEqual([null, reason('e2e', 1), reason('e2e', 1)]);
    first?.();
    const release = await second;
    expect([waits.reason('s2'), waits.reason('s3')]).toEqual([null, reason('migrate', 2)]);
    release?.();
    (await third)?.();
    expect(waits.reason('s3')).toBeNull();
    expect(changes.filter((c) => c.startsWith('s3'))).toEqual([`s3:${JSON.stringify(reason('e2e', 1))}`, `s3:${JSON.stringify(reason('migrate', 2))}`, 's3:null']);
  });

  it('F08 R2b: huỷ trong lúc chờ → hết lý do; bên gọi vẫn nhận `onWait` của mình', async () => {
    const { waits, acquire } = boot();
    const release = await acquire(1, 'e2e');
    const ac = new AbortController();
    const seen: unknown[] = [];
    const waiting = acquire(2, 'e2e', { signal: ac.signal, onWait: (h) => seen.push(h) });
    expect(waits.reason('s2')).toEqual(reason('e2e', 1));
    expect(seen).toEqual([{ sessionSeq: 1, check: 'e2e' }]);
    ac.abort();
    expect(await waiting).toBeNull();
    expect(waits.reason('s2')).toBeNull();
    release?.();
  });

  it('F08 R7: Self-test giữ khoá → `sessionSeq: null`; Self-test phải chờ → không ghi lý do cho session nào; bỏ nghe thì không báo nữa', async () => {
    const { waits, changes, acquire } = boot();
    const heard: string[] = [];
    const off = waits.watch((id) => heard.push(id));
    const selfTest = await acquire(0, 'e2e');
    const session = acquire(2, 'e2e');
    expect(waits.reason('s2')).toEqual(reason('e2e', null));
    off();
    selfTest?.();
    const held = await session;
    const again = acquire(0, 'e2e');
    held?.();
    (await again)?.();
    expect(heard).toEqual(['s2']);
    expect(changes.map((c) => c.slice(0, 2))).toEqual(['s2', 's2']);
  });
});
