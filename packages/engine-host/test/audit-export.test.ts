// T-13-06: `audit.export` qua router của engine thật (DB file better-sqlite3 — bài học #318: tham số `?` của
// `auditEventQuery` phải chạy được trên driver thật, không chỉ `node:sqlite` của harness lõi). AC-13-13 phần xuất:
// kèm transcript → `audit_exported` `includeTranscripts: true` `actor=user`; INV-12: transcript che secret như gói chẩn đoán.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { type AuditJobEvent, type AuditKeyring, createEngineClient } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const P1 = '01JF00000000000000000000P1';
const S1 = '01JF00000000000000000000S1';
const S2 = '01JF00000000000000000000S2';
const RUN = '01JF00000000000000000000AA';
const ENV_SECRET = 'bí-mật-trong-file-env-0123456789';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function seed(engine: Engine, projectRoot: string): void {
  const { db, events } = engine.services;
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(P1, 'p', projectRoot);
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  const ins = db.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'h1', 't', '{}', 'done', 0, 0)");
  ins.run(S1, 1, P1);
  ins.run(S2, 2, null);
  const ev = (type: string, sessionId: string | null, payload: object) =>
    events.transact((emit) => emit({ type, actor: 'user', sessionId, payload } as never));
  ev('policy_override', S1, { reason: 'a' }); // 1: thuộc P1
  ev('policy_override', S2, { reason: 'b' }); // 2: session khác project
  ev('project_updated', null, { projectId: P1, changes: {} }); // 3: không session, payload.projectId = P1
  ev('step_started', S1, { stepId: 'x' }); // 4: loại khác
}

async function exportVia(engine: Engine, input: object): Promise<AuditJobEvent> {
  const pair = transportPair();
  engine.connect(pair.server);
  const client = createEngineClient(pair.client);
  const got: AuditJobEvent[] = [];
  client.subscribe('audit', (evs) => got.push(...evs));
  const { jobId } = await client.call('audit.export', input as never);
  for (let i = 0; i < 200; i++) {
    const last = got.filter((e) => e.jobId === jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('export chưa xong');
}

describe('engine-host — audit.export (T-13-06)', () => {
  it('AC-13-13 / INV-12: lọc project + loại trên better-sqlite3, kèm transcript (.gz) đã che secret → audit_exported includeTranscripts true', async () => {
    const home = tempHome();
    const projectRoot = tempHome('aidev project ');
    fs.writeFileSync(path.join(projectRoot, '.env'), `TOKEN_X=${ENV_SECRET}\n`);
    const engine = startEngine({ aidevHome: home, keyring: RING, workflowsDir: null });
    engines.push(engine);
    seed(engine, projectRoot);
    const dir = path.join(home, 'sessions', S1, 'transcript');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${RUN}-1.jsonl.gz`), zlib.gzipSync(`${JSON.stringify({ ts: 5, item: { kind: 'text', text: `key ${ENV_SECRET}` } })}\n`));
    const file = path.join(tempHome('aidev out '), 'audit.jsonl');
    const filter = { projectId: P1, types: ['policy_override', 'project_updated'] };
    const last = await exportVia(engine, { path: file, filter, includeTranscripts: true });
    expect(last).toMatchObject({ state: 'done', result: { path: file, count: 2, auditRecorded: true } });
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain(ENV_SECRET);
    const rows = text.trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows.map((r) => [r['kind'], r['id'] ?? r['turn']])).toEqual([['event', 1], ['event', 3], ['transcript', 1]]);
    expect(rows[2]).toMatchObject({ sessionId: S1, stepRunId: RUN, item: { text: 'key [REDACTED]' } });
    const exported = engine.services.db
      .prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'audit_exported'")
      .all<{ actor: string; p: string }>();
    expect(exported).toHaveLength(1);
    expect(exported[0]?.actor).toBe('user');
    expect(JSON.parse(exported[0]?.p ?? '{}')).toEqual({ filter, count: 2, includeTranscripts: true });
  });

  it('F13 R6: path đã tồn tại → conflict qua router', async () => {
    const engine = startEngine({ aidevHome: tempHome(), keyring: RING, workflowsDir: null });
    engines.push(engine);
    const file = path.join(tempHome('aidev out '), 'có rồi.jsonl');
    fs.writeFileSync(file, '');
    const res = await engine.dispatch({ apiVersion: 1, id: 'x1', kind: 'command', name: 'audit.export', input: { path: file } } as never);
    expect(res).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'path_exists' } });
  });
});
