// Spike S7 — utilityProcess ("engine"): nhận keyring qua MessagePort lúc khởi động, ghi chuỗi event có xoay khoá, verify.
import type { MessagePortMain } from 'electron';
import { performance } from 'node:perf_hooks';
import { appendEvent, EMPTY_HEAD, rotateKey, type ChainHead, type EventRow, type Keyring } from '../chain.ts';
import { importInEngine, type exportForEngine } from '../keystore.ts';
import { createVerifier } from '../verify.ts';

const PER_KEY = 2_000;

function simulate(ring: Keyring): Record<string, unknown> {
  const usable = [...ring.keys.values()].filter((k) => k.key !== null).map((k) => k.id);
  const rows: EventRow[] = [];
  let head: ChainHead = EMPTY_HEAD;
  const t0 = performance.now();
  usable.forEach((id, i) => {
    if (i > 0) {
      const r = rotateKey(head, ring, id, new Date().toISOString());
      rows.push(r.row);
      head = r.head;
    }
    const sub: Keyring = { ...ring, activeKeyId: id };
    for (let n = 0; n < PER_KEY; n++) {
      const r = appendEvent(head, sub, { ts: new Date().toISOString(), sessionId: 's1', type: 'session_state', actor: 'system', payload: { n } });
      rows.push(r.row);
      head = r.head;
    }
  });
  const appendMs = performance.now() - t0;
  const t1 = performance.now();
  const v = createVerifier(ring, [{ id: head.lastId, hash: head.lastHash }]);
  for (let i = 0; i < rows.length; i += 500) v.push(rows.slice(i, i + 500));
  const result = v.finish();
  return {
    events: rows.length,
    keysUsed: usable,
    appendUsPerEvent: Math.round((appendMs * 1000) / rows.length),
    verifyUsPerEvent: Math.round(((performance.now() - t1) * 1000) / rows.length),
    verify: result,
  };
}

const electronMod = (await import('electron')) as unknown as { default?: Record<string, unknown> } & Record<string, unknown>;
const safeStorageInUtility = 'safeStorage' in electronMod || Boolean(electronMod.default && 'safeStorage' in electronMod.default);

process.parentPort.once('message', (e: { data: unknown; ports: MessagePortMain[] }) => {
  const port = e.ports[0];
  if (!port) throw new Error('Thiếu MessagePort');
  port.on('message', (m: { data: ReturnType<typeof exportForEngine> }) => {
    const ring = importInEngine(m.data);
    port.postMessage({ safeStorageInUtility, ...simulate(ring) });
  });
  port.start();
});
