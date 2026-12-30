// T-13-10: `data.cleanupPreview` qua router của engine thật (DB file better-sqlite3) và provider thật (Claude, Codex) trỏ
// vào thư mục tạm. AC-12-34 phần engine, xem trước: số mục + dung lượng theo loại, session ghim không vào danh sách, phiên
// không do aidev ghi không bị tính, và không file nào đổi.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, createEngineClient } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviders, type Engine, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (p: string, n: number) => `01JF00000000000000000000${p}${n}`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const files = (dir: string) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && !d.name.startsWith('aidev.db')).map((d) => path.join(d.parentPath, d.name)).sort();

describe('engine-host — data.cleanupPreview (T-13-10)', () => {
  it('AC-12-34: đo transcript và file phiên Claude / Codex của aidev trên thư mục tạm; bỏ session ghim và phiên của dev', async () => {
    const home = tempHome();
    const codexHome = tempHome('codex home ');
    const providers = await createProviders({ e2e: false, isPackaged: false, resourcesPath: '', aidevHome: home, codex: { env: { CODEX_HOME: codexHome } } });
    const engine = startEngine({ aidevHome: home, keyring: RING, workflowsDir: null, providers, now: () => NOW });
    engines.push(engine);
    const { db } = engine.services;
    db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
    const seed = (n: number, pinned: boolean, turns: [provider: string, sdk: string][]) => {
      db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, pinned, created_at, updated_at, ended_at)
        VALUES (?, ?, 'h1', 't', '{}', 'succeeded', ?, 0, 0, ?)`).run(id('S', n), n, pinned ? 1 : 0, NOW - 8 * DAY);
      db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'a', 1, 1, 'passed')").run(id('R', n), id('S', n));
      turns.forEach(([p, sdk], i) => {
        db.prepare('INSERT INTO agent_turns (id, step_run_id, provider, sdk_session_id) VALUES (?, ?, ?, ?)').run(id('T', n * 2 + i), id('R', n), p, sdk);
        write(path.join(home, 'sessions', id('S', n), 'transcript', `${id('R', n)}-${i + 1}.jsonl`), '{"ts":1}\n');
      });
    };
    seed(1, false, [['claude', uuid(1)], ['codex', uuid(2)]]);
    seed(2, true, [['claude', uuid(3)], ['codex', uuid(4)]]);
    const claudeFile = (n: number) => path.join(home, 'claude', 'projects', 'C--w', `${uuid(n)}.jsonl`);
    const codexFile = (n: number) => path.join(codexHome, 'sessions', '2026', '12', '01', `rollout-2026-12-01T00-00-00-${uuid(n)}.jsonl`);
    for (const [n, size] of [[1, 100], [3, 1000], [9, 5000]] as const) write(claudeFile(n), 'x'.repeat(size)); // 9: không do aidev ghi
    for (const [n, size] of [[2, 20], [4, 2000], [8, 7000]] as const) write(codexFile(n), 'x'.repeat(size));
    const before = [files(home), files(codexHome)];

    const pair = transportPair();
    engine.connect(pair.server);
    const client = createEngineClient(pair.client);
    const plan = await client.call('data.cleanupPreview', {});
    expect(plan.kinds).toEqual([
      { kind: 'transcript_gzip', items: 2, bytes: 18 },
      { kind: 'transcript_purge', items: 0, bytes: 0 },
      { kind: 'sdk_session', items: 2, bytes: 120 },
      { kind: 'attachments', items: 0, bytes: 0 },
    ]);
    expect(plan.expiresAt).toBeGreaterThan(NOW);
    expect([files(home), files(codexHome)]).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'data_cleanup'").get()).toEqual({ n: 0 });

    // Bật xoá thân transcript 7 ngày: cùng các tệp đó chuyển sang loại xoá.
    await client.call('settings.update', { retention: { purgeTranscripts: { enabled: true, days: 7 } } });
    expect((await client.call('data.cleanupPreview', {})).kinds.map((k) => k.items)).toEqual([0, 2, 2, 0]);
  });
});
