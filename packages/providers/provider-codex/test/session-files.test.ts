import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codexBinary, codexCatalog, codexSessionFiles, codexSessionsDir, createCodexProvider, rolloutFiles } from '../src/index.ts';

const A = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const B = '0199a1b2-c3d4-7e5f-8a9b-111111111111';
/** Phiên Codex khác của dev, không có trong `agent_turns`. */
const OTHER = '0199a1b2-c3d4-7e5f-8a9b-222222222222';
const MISSING = '0199a1b2-c3d4-7e5f-8a9b-999999999999';

const dirs: string[] = [];
afterEach(() => {
  // Windows: `codex.exe` vừa thoát hoặc trình quét virus có thể còn giữ file trong `CODEX_HOME` tạm (EBUSY) → thử lại.
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** `CODEX_HOME` tạm: rollout theo ngày như Codex ghi (S9), thêm file không phải rollout. */
function codexHome(): { home: string; files: Record<'a1' | 'a2' | 'b' | 'other' | 'note', string> } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-codex-home-'));
  dirs.push(home);
  const day = (d: string) => path.join(home, 'sessions', '2026', '12', d);
  const write = (dir: string, name: string, id: string, size: number): string => {
    fs.mkdirSync(dir, { recursive: true });
    // Dòng đầu như rollout thật: thiếu `payload.timestamp` / `cli_version` thì `codex delete` không nhận ra phiên.
    const meta = JSON.stringify({
      timestamp: '2026-12-17T10:00:00.000Z',
      type: 'session_meta',
      payload: {
        id,
        timestamp: '2026-12-17T10:00:00.000Z',
        cwd: os.tmpdir(),
        originator: 'codex_sdk_ts',
        cli_version: '0.174.0',
        instructions: null,
      },
    });
    const p = path.join(dir, name);
    fs.writeFileSync(p, `${meta}\n${'x'.repeat(Math.max(0, size - meta.length - 1))}`);
    return p;
  };
  const files = {
    a1: write(day('16'), `rollout-2026-12-16T09-00-00-${A}.jsonl`, A, 300),
    a2: write(day('17'), `rollout-2026-12-17T08-00-00-${A}.jsonl`, A, 200),
    b: write(day('17'), `rollout-2026-12-17T08-30-00-${B}.jsonl`, B, 400),
    other: write(day('17'), `rollout-2026-12-17T09-00-00-${OTHER}.jsonl`, OTHER, 500),
    // Tên chứa id nhưng không phải rollout: không đụng.
    note: write(day('17'), `notes-${A}.jsonl`, A, 50),
  };
  return { home, files };
}

const size = (p: string) => fs.statSync(p).size;

/** Codex giả: xoá mọi rollout của thread, ghi lại id được gọi. */
function fakeDelete(home: string, ok = true): { calls: string[]; del: (id: string) => Promise<boolean> } {
  const calls: string[] = [];
  const del = (id: string): Promise<boolean> => {
    calls.push(id);
    if (!ok) return Promise.resolve(false);
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.startsWith('rollout-') && e.name.includes(id)) fs.rmSync(p);
      }
    };
    walk(path.join(home, 'sessions'));
    return Promise.resolve(true);
  };
  return { calls, del };
}

describe('file phiên Codex (F06 R17, F13 R9, T-06-43)', () => {
  it('thư mục phiên = `$CODEX_HOME/sessions`, vắng `CODEX_HOME` → `~/.codex/sessions`', () => {
    expect(codexSessionsDir({ CODEX_HOME: '/x/codex' }, '/h')).toBe(path.join('/x/codex', 'sessions'));
    expect(codexSessionsDir({ CODEX_HOME: '  ' }, '/h')).toBe(path.join('/h', '.codex', 'sessions'));
  });

  it('dung lượng: chỉ cộng rollout của id trong danh sách (mọi ngày); id không còn file → 0; id sai dạng bị bỏ', async () => {
    const { home, files } = codexHome();
    const sf = codexSessionFiles({ env: { CODEX_HOME: home } });
    await expect(sf.sessionFilesSize([A, B])).resolves.toEqual({ bytes: size(files.a1) + size(files.a2) + size(files.b) });
    await expect(sf.sessionFilesSize([A.toUpperCase(), A])).resolves.toEqual({ bytes: size(files.a1) + size(files.a2) });
    await expect(sf.sessionFilesSize([MISSING])).resolves.toEqual({ bytes: 0 });
    await expect(sf.sessionFilesSize([])).resolves.toEqual({ bytes: 0 });
    await expect(sf.sessionFilesSize(['../sessions', `${A}x`, 'my-session-name', '*'])).resolves.toEqual({ bytes: 0 });
    // `CODEX_HOME` chưa có thư mục `sessions`.
    await expect(codexSessionFiles({ env: { CODEX_HOME: path.join(home, 'none') } }).sessionFilesSize([A])).resolves.toEqual({ bytes: 0 });
  });

  it('tên rollout viết hoa id vẫn khớp; symlink trỏ tới rollout không được đếm (review #266)', async () => {
    const { home, files } = codexHome();
    const dir = path.dirname(files.b);
    const upper = path.join(dir, `rollout-2026-12-17T10-00-00-${B.toUpperCase()}.jsonl`);
    fs.writeFileSync(upper, 'x'.repeat(30));
    try {
      fs.symlinkSync(files.other, path.join(dir, `rollout-2026-12-17T11-00-00-${B}.jsonl`));
    } catch {
      // Windows không có quyền tạo symlink: chỉ kiểm phần chữ hoa.
    }
    const sf = codexSessionFiles({ env: { CODEX_HOME: home } });
    await expect(sf.sessionFilesSize([B])).resolves.toEqual({ bytes: size(files.b) + 30 });
    expect(rolloutFiles(path.join(home, 'sessions'), new Set([B])).get(B)?.length).toBe(2);
  });

  it('xoá: chỉ gọi CLI cho id có file; phiên khác của dev và file không phải rollout còn nguyên', async () => {
    const { home, files } = codexHome();
    const { calls, del } = fakeDelete(home);
    const sf = codexSessionFiles({ env: { CODEX_HOME: home }, deleteThread: del });
    await expect(sf.deleteSessionFiles([A, MISSING, 'my-session-name', '../x', A])).resolves.toEqual({ deleted: 1 });
    expect(calls).toEqual([A]);
    expect([files.a1, files.a2].some((f) => fs.existsSync(f))).toBe(false);
    for (const f of [files.b, files.other, files.note]) expect(fs.existsSync(f)).toBe(true);
    // Gọi lại: không còn file → không gọi CLI, không lỗi.
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    expect(calls).toEqual([A]);
  });

  it('CLI lỗi hoặc còn sót file → id đó không được đếm', async () => {
    const { home, files } = codexHome();
    const failing = fakeDelete(home, false);
    const sf = codexSessionFiles({ env: { CODEX_HOME: home }, deleteThread: failing.del });
    await expect(sf.deleteSessionFiles([A, B])).resolves.toEqual({ deleted: 0 });
    expect(failing.calls).toEqual(expect.arrayContaining([A, B]));
    expect(fs.existsSync(files.b)).toBe(true);
    // CLI báo thành công nhưng một file của A vẫn còn.
    const calls: string[] = [];
    const partial = codexSessionFiles({
      env: { CODEX_HOME: home },
      deleteThread: (id) => (calls.push(id), fs.rmSync(files.a2, { force: true }), Promise.resolve(id === A)),
    });
    await expect(partial.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    expect(fs.existsSync(files.a1)).toBe(true);
    // Lần hai không xoá thêm được gì → dừng, không gọi tiếp.
    expect(calls).toEqual([A, A]);
  });

  it('mỗi lệnh chỉ xoá một rollout (Codex trên Windows) → gọi lại tới khi hết file của thread', async () => {
    const { home, files } = codexHome();
    const calls: string[] = [];
    const sf = codexSessionFiles({
      env: { CODEX_HOME: home },
      deleteThread: (id) => {
        calls.push(id);
        const first = [files.a1, files.a2].find((f) => fs.existsSync(f));
        if (first) fs.rmSync(first);
        return Promise.resolve(true);
      },
    });
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 1 });
    expect(calls).toEqual([A, A]);
    expect(fs.existsSync(files.note)).toBe(true);
  });

  it('không có file chạy Codex → không xoá gì, không lỗi', async () => {
    const { home, files } = codexHome();
    const sf = codexSessionFiles({ env: { CODEX_HOME: home }, binary: () => undefined });
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    expect(fs.existsSync(files.a1)).toBe(true);
  });

  it('provider Codex cài cổng file phiên', async () => {
    const { home, files } = codexHome();
    const { calls, del } = fakeDelete(home);
    const p = createCodexProvider({ env: { CODEX_HOME: home }, deleteThread: del });
    await expect(p.sessionFilesSize?.([B])).resolves.toEqual({ bytes: size(files.b) });
    await expect(p.deleteSessionFiles?.([B])).resolves.toEqual({ deleted: 1 });
    expect(calls).toEqual([B]);
  });

  it.skipIf(codexBinary() === undefined)('codexPathOverride được dùng thay file chạy đi kèm SDK, cho cả lệnh xoá và catalog', async () => {
    const { home, files } = codexHome();
    const missing = path.join(home, 'no-such-codex');
    // Override hỏng → lệnh lỗi, kể cả khi file chạy đi kèm SDK có mặt (bỏ qua override thì lệnh thật sẽ xoá được).
    const sf = codexSessionFiles({ env: { CODEX_HOME: home }, codexPathOverride: missing, binary: codexBinary });
    await expect(sf.deleteSessionFiles([B])).resolves.toEqual({ deleted: 0 });
    expect(fs.existsSync(files.b)).toBe(true);
    await expect(codexCatalog({ ...process.env, CODEX_HOME: home }, 30_000, missing)).rejects.toThrow(/ENOENT/);
  }, 60_000);

  // File chạy đi kèm SDK phải tìm thấy trong môi trường dev/test: test CLI thật bên dưới tự bỏ qua khi không thấy, nên
  // thiếu test này thì hàm tìm hỏng (như khi dùng `require.resolve`) không làm test nào đỏ (review #266).
  it('codexBinary tìm thấy file chạy native của Codex đi kèm SDK', () => {
    const bin = codexBinary();
    expect(bin).toEqual(expect.stringMatching(/[\\/]vendor[\\/][^\\/]+[\\/](?:bin|codex)[\\/]codex(?:\.exe)?$/));
    expect(fs.statSync(bin ?? '').isFile()).toBe(true);
  });

  // Codex CLI thật đi kèm SDK, chạy offline trên `CODEX_HOME` tạm (không cần đăng nhập, không tốn token).
  it.skipIf(codexBinary() === undefined)('`codex delete --force` thật: xoá đúng thread, phiên khác còn nguyên', async () => {
    const { home, files } = codexHome();
    // Env thật của máy (như provider dùng `process.env`): trên Windows CLI cần `SystemRoot`, `USERPROFILE`… mà
    // `pickAgentEnv` giữ lại từ nguồn; chỉ `CODEX_HOME` trỏ về thư mục tạm.
    const env = { ...process.env, CODEX_HOME: home };
    // Tắt plugin: không thì mỗi lệnh `codex` chạy `git` ở nền để tải danh mục plugin. `git` đó còn sống sau khi `codex`
    // thoát và giữ `CODEX_HOME` tạm, nên dọn thư mục bị EBUSY; lệnh cũng chậm thêm hàng chục giây.
    fs.writeFileSync(path.join(home, 'config.toml'), '[features]\nplugins = false\n');
    // A có hai rollout: trên Windows mỗi lệnh chỉ xoá một, cổng phải gọi lại tới khi hết. Gọi thẳng file chạy native.
    const sf = codexSessionFiles({ env, binary: codexBinary });
    const res = await sf.deleteSessionFiles([A, B, MISSING]);
    expect({ res, left: [files.a1, files.a2, files.b].filter((f) => fs.existsSync(f)) }).toEqual({ res: { deleted: 2 }, left: [] });
    for (const f of [files.other, files.note]) expect(fs.existsSync(f)).toBe(true);
    // Tối đa 3 lệnh, mỗi lệnh có hạn `DELETE_TIMEOUT_MS`; máy Windows đang tải khởi động `codex.exe` chậm.
  }, 200_000);
});
