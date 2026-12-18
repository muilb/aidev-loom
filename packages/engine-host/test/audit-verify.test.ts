// T-13-03: `audit.verify` qua router của engine thật (DB file better-sqlite3 có trigger chỉ-ghi-thêm, neo ghi ra
// `<AIDEV_HOME>/logs/audit-anchors.log`). AC-13-01 (sửa payload + tính lại hash, không có khoá → broken), AC-13-02 (xoá 5
// event cuối → truncated nhờ neo), F13 R4b (không có khoá → audit_unavailable).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditJobEvent, type AuditKeyring, createEngineClient } from '@aidev/contracts';
import { computeHash, type EventRow, readEventRows } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { anchorFileReader } from '../src/audit.ts';
import { ANCHORS_FILE, type Engine, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(home: string, keyring: AuditKeyring | null = RING): Engine {
  const engine = startEngine({ aidevHome: home, keyring, workflowsDir: null });
  engines.push(engine);
  return engine;
}

function emitMany(engine: Engine, n: number): void {
  for (let i = 0; i < n; i++) {
    engine.services.events.transact((emit) => emit({ type: 'project_updated', actor: 'user', payload: { projectId: 'p', changes: { i } } } as never));
  }
}

/** Chạy `audit.verify` qua router + client thật, chờ event kết thúc trên topic `audit`. */
async function verify(engine: Engine): Promise<AuditJobEvent> {
  const pair = transportPair();
  engine.connect(pair.server);
  const client = createEngineClient(pair.client);
  const got: AuditJobEvent[] = [];
  client.subscribe('audit', (evs) => got.push(...evs));
  const { jobId } = await client.call('audit.verify', {});
  for (let i = 0; i < 200; i++) {
    const last = got.filter((e) => e.jobId === jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('verify chưa xong');
}

function allRows(engine: Engine): EventRow[] {
  const out: EventRow[] = [];
  for (let page = readEventRows(engine.services.db, 0); page.length > 0; page = readEventRows(engine.services.db, page.at(-1)?.id ?? 0)) out.push(...page);
  return out;
}

describe('engine-host — audit.verify (T-13-03)', () => {
  it('AC-13-01: sửa payload một event (bỏ trigger) và tính lại toàn chuỗi hash không có khoá → broken mac_mismatch', async () => {
    const engine = boot(tempHome());
    emitMany(engine, 20);
    expect((await verify(engine)).result).toEqual({ status: 'ok', count: 20, lastId: 20, macUnverified: 0 });
    const { db } = engine.services;
    db.exec('DROP TRIGGER events_no_update');
    let prev = '';
    for (const r of allRows(engine)) {
      if (r.id < 7) {
        prev = r.hash;
        continue;
      }
      const payloadJson = r.id === 7 ? '{"changes":{"i":"sửa"},"projectId":"p"}' : r.payloadJson;
      const hash = computeHash({ ...r, payloadJson, hashPrev: prev });
      db.prepare('UPDATE events SET payload_json = ?, hash_prev = ?, hash = ? WHERE id = ?').run(payloadJson, prev, hash, r.id);
      prev = hash;
    }
    const last = await verify(engine);
    expect(last).toMatchObject({ state: 'done', result: { status: 'broken', count: 6, brokenAt: 7, reason: 'mac_mismatch' } });
  });

  it('AC-13-02: 105 event, tắt engine (neo 100, 105), xoá 5 event cuối → truncated sau 100; dòng neo hỏng bị bỏ', async () => {
    const home = tempHome();
    const first = boot(home);
    emitMany(first, 105);
    first.close();
    const file = path.join(home, ANCHORS_FILE);
    const h = 'ab'.repeat(32);
    fs.appendFileSync(file, `không phải json\n{"id":-1,"hash":"${h}"}\n{"id":1.5,"hash":"${h}"}\n{"id":200,"hash":"zz"}\n{"id":"7"}\n`);
    expect(anchorFileReader(file).read().map((a) => a.id)).toEqual([100, 105]);
    const engine = boot(home);
    engine.services.db.exec('DROP TRIGGER events_no_delete');
    engine.services.db.prepare('DELETE FROM events WHERE id > 100').run();
    expect((await verify(engine)).result).toEqual({ status: 'truncated', count: 100, lastId: 100, anchorId: 105 });
  });

  it('F13 R3: file neo thiếu → không neo (chuỗi đủ vẫn ok)', async () => {
    const home = tempHome();
    expect(anchorFileReader(path.join(home, ANCHORS_FILE)).read()).toEqual([]);
    const engine = boot(home);
    emitMany(engine, 3);
    expect((await verify(engine)).result).toEqual({ status: 'ok', count: 3, lastId: 3, macUnverified: 0 });
  });

  it('F13 R4b: không có khoá audit → audit.verify trả audit_unavailable qua router', async () => {
    const engine = boot(tempHome(), null);
    const res = await engine.dispatch({ apiVersion: 1, id: 'v1', kind: 'command', name: 'audit.verify', input: {} } as never);
    expect(res).toMatchObject({ ok: false, error: { code: 'audit_unavailable', reason: 'no_safe_storage' } });
  });
});
