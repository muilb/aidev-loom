// Nối dây service-attachments (T-18-03, F18 R18): lệnh bản nháp qua router; mở app thì bản nháp cũ mất.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** Phần đầu của một PNG 3×2. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2]);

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
