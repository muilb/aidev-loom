// T-16-12: keyring HMAC `audit-keys.json` bằng safeStorage (API async), chuyển cho engine; bridge
// `window.aidev.audit` (01 §4, F12 R12b) không bao giờ lộ vật liệu khoá (AC-12-36). Cipher giả lập safeStorage
// (blob phụ thuộc "user" như OSCrypt/DPAPI); engine-host THẬT cho phần ghi `key_rotated` / `key_reset`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type AuditKeyStatus, type AuditKeyring, ENGINE_UNAVAILABLE } from '@aidev/contracts';
import { DESKTOP_KEYRING_FILE, startEngine } from '@aidev/engine-host';
import { afterEach, describe, expect, it } from 'vitest';
import { type AuditState, type EngineKeyPort, RESET_REASON_MAX, UNREADABLE_RING, openAuditKeys } from '../src/main/audit.ts';
import { type Cipher, KEY_FILE, loadKeyring, readKeyFile } from '../src/main/audit-keys.ts';
import { handleBridge, installBridge } from '../src/main/bridge.ts';
import type { EngineState } from '../src/main/engine-link.ts';
import { engineEnv } from '../src/main/engine-env.ts';
import { readyConnection } from './fake-connection.ts';
import { IPC } from '../src/shared/ipc.ts';

const KNOWN = 'a1'.repeat(32);

/** safeStorage giả: blob `v10` + XOR theo "user" — user khác không giải mã được (như mất `Local State`). */
function fakeCipher(user = 'u1', o: { available?: boolean; reEncrypt?: boolean } = {}) {
  const pad = createHash('sha256').update(user).digest();
  const xor = (b: Buffer) => Buffer.from(b.map((x, i) => x ^ (pad[i % pad.length] ?? 0)));
  const calls = { encrypt: 0 };
  const cipher: Cipher = {
    isAsyncEncryptionAvailable: async () => o.available ?? true,
    async encryptStringAsync(plain) {
      calls.encrypt++;
      return Buffer.concat([Buffer.from('v10'), createHash('sha256').update(user).digest().subarray(0, 4), xor(Buffer.from(plain, 'utf8'))]);
    },
    async decryptStringAsync(blob) {
      if (!blob.subarray(0, 3).equals(Buffer.from('v10'))) throw new Error('bad prefix');
      if (!blob.subarray(3, 7).equals(createHash('sha256').update(user).digest().subarray(0, 4))) throw new Error('decrypt failed');
      return { result: xor(blob.subarray(7)).toString('utf8'), shouldReEncrypt: o.reEncrypt ?? false };
    },
  };
  return { cipher, calls };
}

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true });
});
function tmpHome(): string {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev keys '));
  homes.push(h);
  return h;
}

/** Engine giả cho bridge audit: ghi lại keyring nhận được, trả trạng thái cấu hình được. */
function fakeEngine(audit: AuditKeyStatus = 'ok') {
  const got: { keyring: AuditKeyring | null; confirmReset?: string }[] = [];
  let keyStatus = audit;
  const port: EngineKeyPort & { engineState: EngineState } = {
    engineState: 'ready',
    state: () => port.engineState,
    audit: () => keyStatus,
    async setKeyring(keyring, confirmReset) {
      got.push({ keyring, ...(confirmReset ? { confirmReset } : {}) });
      keyStatus = 'ok';
      return 'ok';
    },
  };
  return { port, got };
}

/** Cipher mà lần mã hoá chờ tới khi test cho chạy tiếp (để đổi trạng thái engine giữa chừng). */
function gatedCipher() {
  const base = fakeCipher().cipher;
  let started: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((r) => (started = r));
  const cipher: Cipher = {
    ...base,
    async encryptStringAsync(plain) {
      started();
      await new Promise<void>((r) => (release = r));
      return base.encryptStringAsync(plain);
    },
  };
  return { cipher, entered, release: () => release() };
}

const noLog = () => {};

/** Chuỗi chứa vật liệu khoá ở dạng hex (hoa / thường) hoặc base64 (AC-12-36). */
function leaks(text: string, hexKeys: string[]): string[] {
  return hexKeys.filter((h) => {
    const b64 = Buffer.from(h, 'hex').toString('base64');
    return text.toLowerCase().includes(h.toLowerCase()) || text.includes(b64) || text.includes(Buffer.from(h).toString('base64'));
  });
}

describe('T-16-12 — keyring audit-keys.json (ADR-007, INV-03 phần MAC)', () => {
  it('INV-03: lần đầu tạo khoá 32 byte, tệp chỉ có blob mã hoá — không có khoá rõ (hex / base64)', async () => {
    const home = tmpHome();
    const { cipher } = fakeCipher();
    const load = await loadKeyring(home, cipher);
    expect(load.status).toBe('ok');
    if (load.status !== 'ok') return;
    expect(load.created).toBe(true);
    const hex = load.ring.keys[0]?.keyHex ?? '';
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
    const text = fs.readFileSync(path.join(home, KEY_FILE), 'utf8');
    expect(leaks(text, [hex])).toEqual([]);
    expect(JSON.parse(text)).toMatchObject({ version: 1, activeKeyId: load.ring.activeKeyId, keys: [{ id: load.ring.activeKeyId }] });

    const again = await loadKeyring(home, cipher);
    expect(again).toMatchObject({ status: 'ok', created: false, ring: load.ring });
  });

  it('AC-13-09: safeStorage không khả dụng → no_safe_storage, không tạo tệp, engine nhận keyring null', async () => {
    const home = tmpHome();
    const keys = await openAuditKeys({ home, cipher: fakeCipher('u1', { available: false }).cipher, log: noLog });
    expect(keys.initialKeyring).toBeNull();
    expect(keys.state()).toEqual({ status: 'no_safe_storage', keyCount: 0 });
    expect(fs.existsSync(path.join(home, KEY_FILE))).toBe(false);
    keys.connect(fakeEngine('no_safe_storage').port);
    await expect(keys.rotateKey()).rejects.toMatchObject({ error: { code: 'conflict', reason: 'audit_state' } });
    await expect(keys.resetKey('user_confirmed')).rejects.toMatchObject({ error: { code: 'conflict' } });
  });

  it('T-16-12: blob khoá active hỏng / user khác → active_key_lost, KHÔNG ghi đè tệp', async () => {
    const home = tmpHome();
    await loadKeyring(home, fakeCipher('u1').cipher);
    const before = fs.readFileSync(path.join(home, KEY_FILE));
    const load = await loadKeyring(home, fakeCipher('u2').cipher);
    expect(load.status).toBe('active_key_lost');
    if (load.status !== 'active_key_lost') return;
    expect(load.ring?.keys.every((k) => k.keyHex === null)).toBe(true);
    expect(fs.readFileSync(path.join(home, KEY_FILE)).equals(before)).toBe(true);
  });

  it('T-16-12: tệp khoá hỏng (JSON sai) → active_key_lost; resetKey giữ tệp cũ (đổi tên) rồi tạo khoá mới', async () => {
    const home = tmpHome();
    fs.writeFileSync(path.join(home, KEY_FILE), '{ hỏng');
    const keys = await openAuditKeys({ home, cipher: fakeCipher().cipher, log: noLog });
    expect(keys.initialKeyring).toEqual(UNREADABLE_RING);
    // Engine thật nhận keyring giữ chỗ → active_key_lost (không phải no_safe_storage): reason đúng cho audit_unavailable.
    const real = startEngine({ aidevHome: home, dbFile: ':memory:', keyring: keys.initialKeyring });
    expect(real.audit()).toBe('active_key_lost');
    real.close();
    expect(keys.state()).toEqual({ status: 'active_key_lost', keyCount: 0 });
    expect(fs.readFileSync(path.join(home, KEY_FILE), 'utf8')).toBe('{ hỏng');
    const eng = fakeEngine('no_safe_storage');
    keys.connect(eng.port);
    const st = await keys.resetKey('user_confirmed');
    expect(st).toMatchObject({ status: 'ok', keyCount: 1 });
    expect(eng.got[0]?.confirmReset).toBe('user_confirmed');
    const kept = fs.readdirSync(home).filter((f) => f.startsWith(`${KEY_FILE}.unreadable-`));
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(home, kept[0] ?? ''), 'utf8')).toBe('{ hỏng');
  });

  it('T-16-12: crash giữa lúc thay tệp (chỉ còn .prev) → khôi phục khoá cũ, không tạo keyring mới', async () => {
    const home = tmpHome();
    const { cipher } = fakeCipher();
    const first = await loadKeyring(home, cipher);
    fs.renameSync(path.join(home, KEY_FILE), path.join(home, `${KEY_FILE}.prev`));
    const again = await loadKeyring(home, cipher);
    expect(again).toMatchObject({ status: 'ok', created: false });
    if (first.status === 'ok' && again.status === 'ok') expect(again.ring).toEqual(first.ring);
    expect(fs.existsSync(path.join(home, `${KEY_FILE}.prev`))).toBe(false);
  });

  it('ADR-007 Quyết định 7: shouldReEncrypt → mã hoá lại blob, vật liệu khoá giữ nguyên', async () => {
    const home = tmpHome();
    const first = await loadKeyring(home, fakeCipher().cipher);
    const { cipher, calls } = fakeCipher('u1', { reEncrypt: true });
    const load = await loadKeyring(home, cipher);
    expect(load).toMatchObject({ status: 'ok', reEncrypted: 1 });
    expect(calls.encrypt).toBe(1);
    if (first.status === 'ok' && load.status === 'ok') expect(load.ring).toEqual(first.ring);
  });

  it('T-16-12: khoá cũ hỏng, khoá active còn → ok (lost ghi nhận), keyring gửi engine có null cho khoá cũ', async () => {
    const home = tmpHome();
    const { cipher } = fakeCipher();
    const keys = await openAuditKeys({ home, cipher, log: noLog });
    keys.connect(fakeEngine().port);
    await keys.rotateKey();
    const file = readKeyFile(home);
    if (file === null || file === 'unreadable') throw new Error('thiếu tệp');
    const old = file.keys.find((k) => k.id !== file.activeKeyId);
    fs.writeFileSync(path.join(home, KEY_FILE), JSON.stringify({ ...file, keys: file.keys.map((k) => (k === old ? { ...k, blob: 'AAAA' } : k)) }));
    const load = await loadKeyring(home, cipher);
    expect(load).toMatchObject({ status: 'ok', lost: [old?.id] });
    if (load.status === 'ok') expect(load.ring.keys.find((k) => k.id === old?.id)?.keyHex).toBeNull();
  });
});

describe('T-16-12 — bridge window.aidev.audit (01 §4, F12 R12b)', () => {
  it('AC-12-35: rotateKey → khoá mới làm active, khoá cũ retiredAt, keyCount +1, engine nhận cả hai khoá', async () => {
    const home = tmpHome();
    const keys = await openAuditKeys({ home, cipher: fakeCipher().cipher, log: noLog });
    const eng = fakeEngine();
    keys.connect(eng.port);
    const s0 = keys.state();
    expect(s0).toMatchObject({ status: 'ok', keyCount: 1 });
    expect(Date.parse(s0.createdAt ?? '')).not.toBeNaN();
    const s1 = await keys.rotateKey();
    expect(s1.status).toBe('ok');
    expect(s1.keyCount).toBe(2);
    expect(s1.activeKeyId).not.toBe(s0.activeKeyId);
    expect(eng.got[0]?.keyring?.activeKeyId).toBe(s1.activeKeyId);
    expect(eng.got[0]?.keyring?.keys.map((k) => k.id)).toEqual([s0.activeKeyId, s1.activeKeyId]);
    expect(eng.got[0]?.confirmReset).toBeUndefined();
    const file = readKeyFile(home);
    expect(file !== null && file !== 'unreadable' && file.keys[0]?.retiredAt).toBeTruthy();
  });

  it('AC-12-42: resetKey chỉ khi active_key_lost; lý do là văn bản tự do (không rỗng sau trim, ≤ 500), gửi nguyên văn; rotateKey bị từ chối khi mất khoá', async () => {
    const home = tmpHome();
    await loadKeyring(home, fakeCipher('u1').cipher);
    const keys = await openAuditKeys({ home, cipher: fakeCipher('u2').cipher, log: noLog });
    const eng = fakeEngine('active_key_lost');
    keys.connect(eng.port);
    expect(keys.state().status).toBe('active_key_lost');
    await expect(keys.rotateKey()).rejects.toMatchObject({ error: { code: 'conflict', reason: 'audit_state' } });
    for (const bad of ['', '   \n\t ', 'x'.repeat(RESET_REASON_MAX + 1), 42, null, undefined, { reason: 'x' }]) {
      await expect(keys.resetKey(bad)).rejects.toMatchObject({ error: { code: 'invalid_input', reason: 'reset_reason' } });
    }
    expect(eng.got).toHaveLength(0);
    const reason = '  Cài lại Windows, mất khoá cũ — tôi đồng ý tạo khoá mới.\n';
    const st = await keys.resetKey(reason);
    expect(st).toMatchObject({ status: 'ok', keyCount: 2 });
    expect(eng.got).toHaveLength(1);
    expect(eng.got[0]?.confirmReset).toBe(reason);
    expect(eng.got[0]?.keyring?.keys[0]?.keyHex).toBeNull();
    await expect(keys.resetKey('again')).rejects.toMatchObject({ error: { code: 'conflict' } });
  });

  it('F12 R12b: xoay khoá / tạo khoá mới chỉ khi engine sẵn sàng; engine không chạy → engine_unavailable, tệp khoá giữ nguyên', async () => {
    const home = tmpHome();
    const keys = await openAuditKeys({ home, cipher: fakeCipher().cipher, log: noLog });
    const eng = fakeEngine();
    keys.connect(eng.port);
    const before = fs.readFileSync(path.join(home, KEY_FILE), 'utf8');
    const unavailable = { error: { code: 'conflict', reason: ENGINE_UNAVAILABLE } };
    for (const state of ['starting', 'failed', 'stopped'] as const) {
      eng.port.engineState = state;
      await expect(keys.rotateKey()).rejects.toMatchObject(unavailable);
    }
    expect(fs.readFileSync(path.join(home, KEY_FILE), 'utf8')).toBe(before);
    expect(eng.got).toHaveLength(0);
    expect(keys.state()).toMatchObject({ status: 'ok', keyCount: 1 });

    const lost = tmpHome();
    await loadKeyring(lost, fakeCipher('u1').cipher);
    const lostKeys = await openAuditKeys({ home: lost, cipher: fakeCipher('u2').cipher, log: noLog });
    const lostEng = fakeEngine('active_key_lost');
    lostEng.port.engineState = 'failed';
    lostKeys.connect(lostEng.port);
    const lostBefore = fs.readFileSync(path.join(lost, KEY_FILE), 'utf8');
    await expect(lostKeys.resetKey('cài lại máy')).rejects.toMatchObject(unavailable);
    expect(fs.readFileSync(path.join(lost, KEY_FILE), 'utf8')).toBe(lostBefore);
    expect(fs.readdirSync(lost).filter((f) => f.startsWith(KEY_FILE))).toEqual([KEY_FILE]);
    // Engine chạy lại → thao tác được như thường.
    eng.port.engineState = 'ready';
    await expect(keys.rotateKey()).resolves.toMatchObject({ status: 'ok', keyCount: 2 });
  });

  it('F12 R12b: engine dừng trong lúc đang chuẩn bị khoá mới → không ghi tệp, engine_unavailable', async () => {
    const home = tmpHome();
    await loadKeyring(home, fakeCipher().cipher);
    const before = fs.readFileSync(path.join(home, KEY_FILE), 'utf8');
    const gated = gatedCipher();
    const keys = await openAuditKeys({ home, cipher: gated.cipher, log: noLog });
    const eng = fakeEngine();
    keys.connect(eng.port);
    const rotating = keys.rotateKey();
    await gated.entered;
    eng.port.engineState = 'failed';
    gated.release();
    await expect(rotating).rejects.toMatchObject({ error: { code: 'conflict', reason: ENGINE_UNAVAILABLE } });
    expect(fs.readFileSync(path.join(home, KEY_FILE), 'utf8')).toBe(before);
    expect(eng.got).toHaveLength(0);
  });

  it('T-16-12: engine báo active_key_lost (chuỗi ký bằng khoá không có trong tệp) → state active_key_lost', async () => {
    const keys = await openAuditKeys({ home: tmpHome(), cipher: fakeCipher().cipher, log: noLog });
    keys.connect(fakeEngine('active_key_lost').port);
    expect(keys.state().status).toBe('active_key_lost');
  });

  it('AC-12-36: state() và mọi kết quả bridge main → renderer không chứa vật liệu khoá (hex / base64)', async () => {
    const home = tmpHome();
    const logs: unknown[] = [];
    const keys = await openAuditKeys({
      home, cipher: fakeCipher().cipher, log: (e, d) => void logs.push([e, d]), firstKey: Buffer.from(KNOWN, 'hex'),
    });
    expect(keys.initialKeyring?.keys[0]?.keyHex).toBe(KNOWN);
    const eng = fakeEngine();
    keys.connect(eng.port);
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    installBridge({
      ipcMain: { handle: (ch: string, h: never) => void handlers.set(ch, h), on: () => undefined } as never,
      engine: { call: (async () => ({})) as never, subscribe: () => () => undefined, state: () => 'ready' as const },
      pickFolder: async () => null,
      openSession: () => true,
      openProject: () => true, projectDrafts: () => 0, onCommand: () => undefined, focusMain: () => true, shell: { openExternal: async () => {}, openSessionFolder: async () => {}, openLicenses: async () => {} },
      audit: keys,
      connection: readyConnection, broadcast: () => undefined,
      log: (e, d) => void logs.push([e, d]),
    });
    const trusted = { sender: { id: 1 }, senderFrame: { url: 'aidev://app/index.html' } };
    const out = [
      await handlers.get(IPC.auditState)?.(trusted),
      await handlers.get(IPC.auditRotateKey)?.(trusted),
      await handlers.get(IPC.auditResetKey)?.(trusted, 'x'),
      await handlers.get(IPC.auditState)?.(trusted),
    ];
    expect(out[0]).toMatchObject({ ok: true, output: { status: 'ok', keyCount: 1 } });
    expect(out[1]).toMatchObject({ ok: true, output: { status: 'ok', keyCount: 2 } });
    expect(out[2]).toMatchObject({ ok: false, error: { code: 'conflict' } });
    const allKeys = [KNOWN, ...(eng.got[0]?.keyring?.keys.map((k) => k.keyHex ?? '') ?? [])].filter(Boolean);
    expect(allKeys).toHaveLength(3);
    expect(leaks(JSON.stringify(out), allKeys)).toEqual([]);
    expect(leaks(JSON.stringify(logs), allKeys)).toEqual([]);
    expect(Object.keys((out[3] as { output: AuditState }).output).sort()).toEqual(['activeKeyId', 'createdAt', 'keyCount', 'status']);
  });

  it('T-16-12: IPC audit từ sender không phải aidev://app → unsupported, không gọi keyring', async () => {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    let touched = 0;
    const audit = {
      state: () => (touched++, { status: 'ok' as const, keyCount: 1 }),
      rotateKey: async () => (touched++, { status: 'ok' as const, keyCount: 1 }),
      resetKey: async () => (touched++, { status: 'ok' as const, keyCount: 1 }),
    };
    installBridge({
      ipcMain: { handle: (ch: string, h: never) => void handlers.set(ch, h), on: () => undefined } as never,
      engine: { call: (async () => ({})) as never, subscribe: () => () => undefined, state: () => 'ready' as const },
      pickFolder: async () => null,
      openSession: () => true,
      openProject: () => true, projectDrafts: () => 0, onCommand: () => undefined, focusMain: () => true, shell: { openExternal: async () => {}, openSessionFolder: async () => {}, openLicenses: async () => {} },
      audit,
      connection: readyConnection, broadcast: () => undefined,
      log: noLog,
    });
    const evil = { sender: { id: 2 }, senderFrame: { url: 'https://evil.example/' } };
    for (const ch of [IPC.auditState, IPC.auditRotateKey, IPC.auditResetKey]) {
      expect(await handlers.get(ch)?.(evil, 'x')).toMatchObject({ ok: false, error: { code: 'unsupported', reason: 'untrusted_sender' } });
    }
    expect(touched).toBe(0);
    expect(await handleBridge(() => { throw new Error('boom'); })).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  it('ADR-007 Quyết định 8: tên tệp keyring khớp engine-host (headless từ chối AIDEV_HOME của desktop)', () => {
    expect(KEY_FILE).toBe(DESKTOP_KEYRING_FILE);
  });

  it('ADR-007 Quyết định 8: AIDEV_AUDIT_KEY_HEX không bao giờ đi vào env của engine', () => {
    const env = engineEnv({ PATH: 'C:\\Windows', AIDEV_AUDIT_KEY_HEX: KNOWN, aidev_audit_key_hex: KNOWN });
    expect(Object.keys(env).sort()).toEqual(['NoDefaultCurrentDirectoryInExePath', 'PATH']);
  });
});

describe('T-16-12 — keyring tới engine-host thật: key_rotated / key_reset trong chuỗi', () => {
  it('AC-13-15: chưa có event nào, audit.rotateKey → không lỗi; key_rotated là event đầu tiên (hash_prev = 0…0)', async () => {
    const home = tmpHome();
    const keys = await openAuditKeys({ home, cipher: fakeCipher('u1').cipher, log: noLog });
    const engine = startEngine({ aidevHome: home, dbFile: ':memory:', keyring: keys.initialKeyring });
    try {
      keys.connect({ state: () => 'ready', audit: () => engine.audit(), setKeyring: async (k, r) => engine.setKeyring(k, r) });
      const k1 = keys.state().activeKeyId;
      const count = () => engine.services.db.prepare('SELECT COUNT(*) AS n FROM events').get<{ n: number }>()?.n;
      expect(count()).toBe(0);
      const st = await keys.rotateKey();
      expect(st).toMatchObject({ status: 'ok', keyCount: 2 });
      expect(engine.audit()).toBe('ok');
      const rows = engine.services.db
        .prepare('SELECT id, type, key_id AS keyId, hash_prev AS hashPrev, payload_json AS payload FROM events ORDER BY id')
        .all<{ id: number; type: string; keyId: string; hashPrev: string; payload: string }>();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: 1, type: 'key_rotated', keyId: k1, hashPrev: '0'.repeat(64) });
      expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({ fromKeyId: k1, toKeyId: st.activeKeyId });
      // Event sau đó ký bằng khoá mới.
      engine.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user' }));
      expect(engine.services.db.prepare('SELECT key_id AS keyId FROM events WHERE id = 2').get<{ keyId: string }>()?.keyId).toBe(st.activeKeyId);
    } finally {
      engine.close();
    }
  });

  it('INV-03: keyring lúc khởi động → engine ready, ghi event có MAC; xoay → key_rotated; mất khoá + reset → key_reset', async () => {
    const home = tmpHome();
    const keys = await openAuditKeys({ home, cipher: fakeCipher('u1').cipher, log: noLog });
    const engine = startEngine({ aidevHome: home, keyring: keys.initialKeyring });
    try {
      const port: EngineKeyPort = { state: () => 'ready', audit: () => engine.audit(), setKeyring: async (k, r) => engine.setKeyring(k, r) };
      keys.connect(port);
      expect(engine.audit()).toBe('ok');
      engine.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user' }));
      const k1 = keys.state().activeKeyId;
      await keys.rotateKey();
      const rows = () =>
        engine.services.db.prepare('SELECT type, key_id AS keyId, mac FROM events ORDER BY id').all<{ type: string; keyId: string; mac: string }>();
      expect(rows().map((r) => [r.type, r.keyId])).toEqual([['settings_changed', k1], ['key_rotated', k1]]);
      expect(rows().every((r) => /^[0-9a-f]{64}$/.test(r.mac))).toBe(true);
    } finally {
      engine.close();
    }

    // Mở lại dưới "user" khác: khoá active mất → engine active_key_lost → resetKey ghi key_reset.
    const lostKeys = await openAuditKeys({ home, cipher: fakeCipher('u2').cipher, log: noLog });
    const engine2 = startEngine({ aidevHome: home, keyring: lostKeys.initialKeyring });
    try {
      lostKeys.connect({ state: () => 'ready', audit: () => engine2.audit(), setKeyring: async (k, r) => engine2.setKeyring(k, r) });
      expect(engine2.audit()).toBe('active_key_lost');
      expect(lostKeys.state().status).toBe('active_key_lost');
      // AC-12-42: lý do tự do (500 ký tự, có dấu) ghi nguyên văn vào key_reset.reason.
      const reason = `Máy mới — ${'á'.repeat(RESET_REASON_MAX - 10)}`;
      expect(reason).toHaveLength(RESET_REASON_MAX);
      const st = await lostKeys.resetKey(reason);
      expect(st.status).toBe('ok');
      expect(engine2.audit()).toBe('ok');
      const last = engine2.services.db
        .prepare('SELECT type, key_id AS keyId, payload_json AS payload FROM events ORDER BY id DESC LIMIT 1')
        .get<{ type: string; keyId: string; payload: string }>();
      expect(last).toMatchObject({ type: 'key_reset', keyId: st.activeKeyId });
      expect((JSON.parse(last?.payload ?? '{}') as { reason?: string }).reason).toBe(reason);
    } finally {
      engine2.close();
    }
  });
});
