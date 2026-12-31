// Lỗi API `audit_unavailable` (02 §13, F13 R4b): command cần ghi event bị từ chối kèm reason; query vẫn chạy.
import { ApiFailure, type AuditKeyring, createEngineClient } from '@aidev/contracts';
import { registerAuditViewHandlers } from '@aidev/service-views';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, registerAppHandlers, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const KEY = '5a'.repeat(32);
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: KEY }] };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

/** Giả lập handler của luồng A: `session.create` kiểm sớm rồi ghi event trong transaction; `settings.update` chỉ ghi event. */
function boot(keyring: AuditKeyring | null) {
  const engine = startEngine({
    aidevHome: tempHome(), keyring, dbFile: ':memory:',
    registrars: [
      registerAppHandlers,
      registerAuditViewHandlers,
      (r) => {
        r.handle('session.create', () => {
          r.services.events.assertWritable();
          throw new Error('không tới đây khi thiếu khoá');
        });
        r.handle('settings.update', () => {
          r.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user', payload: { keys: ['ui.theme'] } }));
          return { ok: true } as never;
        });
      },
    ],
  });
  engines.push(engine);
  const pair = transportPair();
  engine.connect(pair.server);
  return { engine, client: createEngineClient(pair.client) };
}

async function errorOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  return null;
}

describe('engine-host — audit_unavailable qua API', () => {
  it('AC-13-09: không có safeStorage → session.create trả audit_unavailable, reason no_safe_storage; query vẫn chạy', async () => {
    const { engine, client } = boot(null);
    const create = await errorOf(client.call('session.create', { workflowId: 'chat', request: 'xin chào' }));
    expect(create).toMatchObject({ code: 'audit_unavailable', reason: 'no_safe_storage' });
    const update = await errorOf(client.call('settings.update', { general: { theme: 'dark' } }));
    expect(update).toMatchObject({ code: 'audit_unavailable', reason: 'no_safe_storage' });
    await expect(client.call('ping', {})).resolves.toEqual({ pong: true, apiVersion: 1 });
    expect(engine.services.db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n).toBe(0);
  });

  it('AC-13-11: khoá của chuỗi mất → audit_unavailable, reason active_key_lost; sau khi tạo khoá mới thì ghi lại được', async () => {
    const { engine } = boot(RING);
    const write = () =>
      engine.dispatch({ apiVersion: 1, id: 'w', kind: 'command', name: 'session.create', input: { workflowId: 'chat', request: 'x' } });
    engine.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user', payload: { keys: ['general.theme'] } }));
    expect(engine.setKeyring({ activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: null }] })).toBe('active_key_lost');
    expect(await write()).toMatchObject({ ok: false, error: { code: 'audit_unavailable', reason: 'active_key_lost' } });
    // emit trong transaction cũng trả đúng mã (không chỉ khi handler kiểm sớm)
    const viaEmit = await engine.dispatch({ apiVersion: 1, id: 'u', kind: 'command', name: 'settings.update', input: { general: { theme: 'dark' } } });
    expect(viaEmit).toMatchObject({ ok: false, error: { code: 'audit_unavailable', reason: 'active_key_lost' } });
    expect(await engine.dispatch({ apiVersion: 1, id: 'p', kind: 'query', name: 'ping', input: {} })).toMatchObject({ ok: true });
    // Màn Audit vẫn đọc được: mất khoá chỉ chặn ghi, không giấu event đã có; hai lần ghi bị từ chối không để lại dòng nào.
    expect(await engine.dispatch({ apiVersion: 1, id: 'l', kind: 'query', name: 'audit.list', input: { filter: {} } })).toMatchObject({
      ok: true, output: { items: [{ id: 1, type: 'settings_changed' }] },
    });
    const fresh = { activeKeyId: 'k2', keys: [{ id: 'k1', keyHex: null }, { id: 'k2', keyHex: '6b'.repeat(32) }] };
    expect(engine.setKeyring(fresh, 'decrypt_failed')).toBe('ok');
    expect(await write()).toMatchObject({ ok: false, error: { code: 'internal' } });
  });
});
