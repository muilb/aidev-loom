// Nối dây service-attachments (T-18-03, F18 R18): lệnh bản nháp qua router; mở app thì bản nháp cũ mất.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeOf } from '@aidev/kernel';
import { afterEach, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** Phần đầu của một PNG 3×2. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2]);

const SID = `01J${'S'.padStart(23, '0')}`;
/** Session có hai ảnh đã gửi, ảnh thứ hai đã dọn. Đường gửi thật nối ở T-18-06, T-18-07. */
function plant({ services: { db } }: Engine, home: string): { hash: string; ids: string[] } {
  const hash = createHash('sha256').update(PNG).digest('hex');
  const dir = path.join(home, 'sessions', SID, 'inputs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, hash), PNG);
  db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, resumable, iteration, budget_json, usage_json, pinned, archived, created_at, updated_at)
    VALUES ('${SID}', 1, 'w', 't', '{}', 'succeeded', 0, 1, '{}', '{}', 0, 0, 1, 1)`);
  const ids = ['A', 'B'].map((c) => `01J${c.padStart(23, '0')}`);
  [['cũ.png', hash, 'kept'], ['đã dọn.png', 'f'.repeat(64), 'cleaned']].forEach(([name, h, state], i) => db.prepare(`INSERT INTO session_inputs
    (id, session_id, position, kind, name, media_type, bytes, width, height, hash, state, created_at) VALUES (?, ?, ?, 'image', ?, 'image/png', ?, 3, 2, ?, ?, 1)`).run(ids[i] ?? '', SID, i, name ?? '', PNG.length, h ?? '', state ?? ''));
  return { hash, ids };
}

function open(aidevHome: string) {
  const engine = startEngine({ aidevHome, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] }, dbFile: ':memory:' });
  engines.push(engine);
  const send = async (kind: 'command' | 'query', name: string, input: object) => (await engine.dispatch({ apiVersion: 1, id: 'r', kind, name, input } as never)) as { ok: boolean; output?: never; error?: object };
  return { engine, send };
}

it('nhận, xem, bỏ một bản nháp; mở lại app → bản nháp sót lại không còn, cả file lẫn mã', async () => {
  const home = tempHome();
  const dir = path.join(home, 'tmp', 'attachments');
  const first = open(home);
  const added = await first.send('command', 'attachment.add', { name: 'a.png', data: PNG });
  const { id } = (added.output as unknown as { attachment: { id: string } }).attachment;
  expect(await first.send('query', 'attachment.get', { id })).toMatchObject({ ok: true, output: { kind: 'image', attachment: { id, width: 3, height: 2 }, data: PNG } });
  const other = await first.send('command', 'attachment.add', { name: 'b.png', data: PNG });
  expect(await first.send('command', 'attachment.remove', { id })).toMatchObject({ ok: true });
  expect(await first.send('query', 'attachment.get', { id })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  const left = (other.output as unknown as { attachment: { id: string } }).attachment.id;
  expect(fs.readdirSync(dir)).toEqual([left]);
  first.engine.close();

  const second = open(home);
  expect(fs.existsSync(dir)).toBe(false);
  expect(await second.send('query', 'attachment.get', { id: left })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  expect(await second.send('command', 'attachment.add', { name: '.env', data: PNG })).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'sensitive_name' } });
});

it('F18 R19, R21: xem và chép đính kèm đã gửi; đã dọn → `not_found` kèm `cleaned`, còn lệnh xoá không chạm tới nó', async () => {
  const home = tempHome();
  const { engine, send } = open(home);
  const { hash, ids } = plant(engine, home);
  expect(await send('query', 'attachment.get', { id: ids[0] })).toMatchObject({ ok: true, output: { kind: 'image', attachment: { id: ids[0], name: 'cũ.png' }, data: PNG } });
  expect(await send('command', 'attachment.remove', { id: ids[0] })).toMatchObject({ ok: true });
  expect(await send('command', 'attachment.copy', { ids })).toMatchObject({ ok: true, output: { attachments: [{ name: 'cũ.png', width: 3 }], gone: ['đã dọn.png'] } });
  expect(await send('query', 'attachment.get', { id: ids[1] })).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'cleaned' } });
  expect(fs.readdirSync(path.join(home, 'sessions', SID, 'inputs'))).toEqual([hash]);
});

it('F18 R21: tách session hỏi cổng của lõi → chép file còn, nêu tên file đã dọn; bỏ bản chép thì không còn gì', () => {
  const home = tempHome();
  const { engine } = open(home);
  plant(engine, home);
  const port = runtimeOf(engine.services)?.attachments;
  const copied = port?.copy(SID);
  expect([copied?.ids.length, copied?.gone]).toEqual([1, ['đã dọn.png']]);
  const drafts = path.join(home, 'tmp', 'attachments');
  expect(fs.readdirSync(drafts)).toEqual(copied?.ids);
  port?.drop(copied?.ids ?? []);
  expect(fs.readdirSync(drafts)).toEqual([]);
});
