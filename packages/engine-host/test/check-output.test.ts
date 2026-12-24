// T-03-12: `CheckOutputPort` của engine-host (F03 R6) — đuôi file output check trong `<AIDEV_HOME>/sessions/<id>/`, chỉ
// đúng thư mục của session đó; nối vào `session.checks` của engine (tab Kiểm tra / thẻ duyệt).
import fs from 'node:fs';
import path from 'node:path';
import { CHECK_OUTPUT_TAIL_MAX_BYTES } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { checkOutputPort } from '../src/check-output.ts';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const SID = '01JF0000000000000000000C01';
const OTHER = '01JF0000000000000000000C02';

function home(): { root: string; logs: string } {
  const root = tempHome('aidev check out ');
  const logs = path.join(root, 'sessions', SID, 'artifacts', 'checks');
  fs.mkdirSync(logs, { recursive: true });
  return { root, logs };
}

const write = (file: string, text: string | Buffer): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

/** Liên kết thư mục: junction trên Windows (không cần quyền admin), symlink chỗ khác. */
function linkDir(target: string, at: string): boolean {
  try {
    fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

describe('checkOutputPort (F03 R6, T-03-12)', () => {
  it('file ngắn: trả nguyên văn, không cắt; đường dẫn tuyệt đối hay tương đối thư mục session', async () => {
    const h = home();
    const file = write(path.join(h.logs, 'test-1.log'), 'ok\nđạt\n');
    const port = checkOutputPort(h.root);
    await expect(port.tail(SID, file, 100)).resolves.toEqual({ text: 'ok\nđạt\n', truncated: false });
    await expect(port.tail(SID, path.join('artifacts', 'checks', 'test-1.log'), 100)).resolves.toEqual({ text: 'ok\nđạt\n', truncated: false });
  });

  it('file dài: chỉ maxBytes byte cuối, truncated', async () => {
    const h = home();
    const body = `${'a'.repeat(CHECK_OUTPUT_TAIL_MAX_BYTES)}CUỐI`;
    const file = write(path.join(h.logs, 'lint-1.log'), body);
    const t = await checkOutputPort(h.root).tail(SID, file, 10);
    expect(t?.truncated).toBe(true);
    expect(Buffer.byteLength(t?.text ?? '', 'utf8')).toBeLessThanOrEqual(10);
    expect(t?.text.endsWith('CUỐI')).toBe(true);
    // Đúng bằng trần: không cắt.
    const exact = write(path.join(h.logs, 'lint-2.log'), 'x'.repeat(10));
    await expect(checkOutputPort(h.root).tail(SID, exact, 10)).resolves.toEqual({ text: 'x'.repeat(10), truncated: false });
  });

  it('chưa có file / chưa có thư mục session → null', async () => {
    const h = home();
    const port = checkOutputPort(h.root);
    await expect(port.tail(SID, path.join(h.logs, 'nope.log'), 100)).resolves.toBeNull();
    await expect(port.tail(OTHER, path.join(h.root, 'sessions', OTHER, 'a.log'), 100)).resolves.toBeNull();
  });

  it('chỉ đọc trong thư mục của đúng session', async () => {
    const h = home();
    const port = checkOutputPort(h.root);
    const other = write(path.join(h.root, 'sessions', OTHER, 'artifacts', 'checks', 'test-1.log'), 'của session khác');
    const outside = write(path.join(h.root, 'aidev.log'), 'ngoài');
    await expect(port.tail(SID, other, 100)).rejects.toThrow('ngoài thư mục session');
    await expect(port.tail(SID, outside, 100)).rejects.toThrow('ngoài thư mục session');
    await expect(port.tail(SID, path.join('..', OTHER, 'artifacts', 'checks', 'test-1.log'), 100)).rejects.toThrow('ngoài thư mục session');
    await expect(port.tail(SID, path.join(h.root, 'sessions', SID), 100)).rejects.toThrow('ngoài thư mục session');
    // Ngoài thư mục session mà chưa có file: vẫn từ chối, không trả null.
    await expect(port.tail(SID, path.join(h.root, 'nope.log'), 100)).rejects.toThrow('ngoài thư mục session');
    await expect(port.tail('..', outside, 100)).rejects.toThrow('mã session');
    await expect(port.tail(`${SID}${path.sep}..`, outside, 100)).rejects.toThrow('mã session');
    // Thư mục, không phải file → null.
    await expect(port.tail(SID, h.logs, 100)).resolves.toBeNull();
  });

  it('liên kết trong thư mục session trỏ ra ngoài → từ chối', async () => {
    const h = home();
    const away = tempHome('aidev check away ');
    write(path.join(away, 'x.log'), 'ngoài');
    if (!linkDir(away, path.join(h.logs, 'lk'))) return;
    await expect(checkOutputPort(h.root).tail(SID, path.join(h.logs, 'lk', 'x.log'), 100)).rejects.toThrow('ngoài thư mục session');
    // Liên kết trỏ vào trong thư mục session vẫn đọc được.
    write(path.join(h.root, 'sessions', SID, 'real', 'y.log'), 'trong');
    if (!linkDir(path.join(h.root, 'sessions', SID, 'real'), path.join(h.logs, 'in'))) return;
    await expect(checkOutputPort(h.root).tail(SID, path.join(h.logs, 'in', 'y.log'), 100)).resolves.toEqual({ text: 'trong', truncated: false });
  });
});

describe('engine nối CheckOutputPort vào session.checks (T-03-12)', () => {
  const engines: Engine[] = [];
  afterEach(() => engines.splice(0).forEach((e) => e.close()));

  it('đuôi output check hiện trên tab Kiểm tra', async () => {
    const h = home();
    const engine = startEngine({ aidevHome: h.root, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: 'ab'.repeat(32) }] }, dbFile: ':memory:', workflowsDir: null });
    engines.push(engine);
    const { db } = engine.services;
    const wf = { schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', steps: [{ id: 'test', uses: 'check', with: {} }] };
    db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', ?, 0)").run(JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }));
    db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, 1, 'h1', 't', '{}', 'succeeded', 0, 0)").run(SID);
    const ok = write(path.join(h.logs, 'test-1.log'), '2 tests passed\n');
    const out = (outputPath: string, name: string) => ({ name, status: 'passed', exitCode: 0, durationMs: 1, summary: null, findings: [], outputPath, cached: false, flaky: false });
    const outside = write(path.join(h.root, 'x.log'), 'ngoài');
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES ('01JF00000000000000000R0001', ?, 'test', 1, 1, 'passed', ?)")
      .run(SID, JSON.stringify({ checkedSha: 'c'.repeat(40), results: [out(ok, 'test'), out(outside, 'lint')] }));
    const res = await engine.dispatch({ apiVersion: 1, id: 'q', kind: 'query', name: 'session.checks', input: { sessionId: SID } });
    expect(res).toMatchObject({ ok: true });
    const results = (res as { output: { items: { output: { results: { name: string; outputTail: string | null }[] } }[] } }).output.items[0]?.output.results;
    expect(results?.map((r) => [r.name, r.outputTail])).toEqual([['test', '2 tests passed\n'], ['lint', null]]);
  });
});
