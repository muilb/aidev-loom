/// <reference lib="dom" />
// T-12-42 (c): AC-12-17 (đủ), INV-12 trên bản đóng gói E2E. Workflow của project có bước `decide`, Jev là máy chủ giả trên
// loopback trong process test (bản E2E đổi host qua `AIDEV_E2E_JEV_URL`, chỉ khi `__AIDEV_E2E__`; engine-host `e2e-deps.ts`).
// Adapter Jev thật đọc khoá giả từ biến cấu hình (tên biến không có chữ KEY / TOKEN) và gửi đi như với Jev thật; máy chủ giả
// chỉ trả lời khi đúng khoá. Sau đó quét: DB, log và mọi file trong `<AIDEV_HOME>`, gói chẩn đoán, env của process engine
// sinh ra cho bước `check` (cùng allowlist 02 §5 với process agent; agent của bản E2E là provider giả chạy trong engine, nên
// env của process agent thật — claude / codex — kiểm ở engine-host `settings-decisions.test.ts`). Không có giá trị khoá
// nào, dạng nguyên văn, UTF-16, hex hay base64. Test không in khoá: chỉ so tên file / cách mã hoá khi thấy.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, sessionIds, stepStates, tmp } from './packaged.ts';
import { unzip } from './unzip.ts';

/** Khoá giả dựng lúc chạy: biến cấu hình và biến mặc định của profile (không dùng thì cũng không được lọt). */
const KEY = ['e2e', 'jev', randomBytes(16).toString('hex')].join('_');
const KEY_DEFAULT = ['e2e', 'ts', randomBytes(16).toString('hex')].join('_');
const KEY_ENV = 'JEV_E2E_VAL';
const TITLE = 'E2E phân loại';
const REQUEST = 'Sửa lỗi chính tả trong README';
/** Tên file env do bước check ghi vào TEMP (ngẫu nhiên để các lần chạy không lẫn). */
const DUMP = `aidev-e2e-env-${randomBytes(6).toString('hex')}.json`;

const WORKFLOW = `schema: aidev/workflow@1
id: e2e-phan-loai
title: ${TITLE}
input: { request: required }
workspace: worktree
steps:
  - id: kind
    uses: decide
    with:
      state: "{{session.request}}"
      question:
        type: choice
        instructions: What kind of change does the task ask for?
        options:
          docs: Changes documentation only
          feature: Adds new behaviour
      threshold: 0.85
      on_uncertain: human
  - id: env
    uses: check
    when: steps.kind.output.label == docs
    with: { checks: [envdump] }
`;
const DUMP_SCRIPT = `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
fs.writeFileSync(path.join(os.tmpdir(), '${DUMP}'), JSON.stringify(process.env));
`;

type Seen = { method: string; path: string; authOk: boolean };
type Question = { type: string; criteria: Record<string, string> | string[] };

/** Trả lời Jev cho một câu hỏi: `choice` chọn `docs` (nếu có) với xác suất 0.97; `noul` 0.05; `score` mức 0. */
function answer(q: Question): unknown {
  if (q.type === 'noul') return { type: 'noul', noul: 0.05 };
  const labels = Array.isArray(q.criteria) ? q.criteria.map((_, i) => String(i)) : Object.keys(q.criteria);
  const pick = labels.includes('docs') ? 'docs' : (labels[0] ?? '0');
  const probabilities = Object.fromEntries(labels.map((l) => [l, l === pick ? 0.97 : 0.03 / Math.max(1, labels.length - 1)]));
  return q.type === 'choice' ? { type: 'choice', choice: pick, confidence: 0.97, probabilities } : { type: 'score', score: 0, confidence: 0.97, probabilities };
}

/** Máy chủ Jev giả: sai / thiếu khoá → 401; ghi method, path và khoá có đúng không (không ghi khoá, state hay câu trả lời). */
async function fakeJev(): Promise<{ origin: string; seen: Seen[]; close(): void }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const authOk = req.headers.authorization === `Bearer ${KEY}`;
      const url = new URL(req.url ?? '/', 'http://x');
      seen.push({ method: req.method ?? '', path: url.pathname, authOk });
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (!authOk) return send(401, { detail: 'Invalid API key' });
      if (req.method === 'GET' && url.pathname === '/v1/models') return send(200, { data: [{ id: 'jev-latest' }] });
      if (req.method === 'POST' && url.pathname === '/v1/systemone') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string; questions: Record<string, Question> };
        const answers = Object.fromEntries(Object.entries(body.questions).map(([k, q]) => [k, answer(q)]));
        return send(200, { model: body.model, answers, usage: { input_tokens: 21, output_tokens: 3 } });
      }
      send(404, { detail: 'not found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() };
}

/** Các dạng của mỗi khoá có thể nằm trong file: nguyên văn UTF-8 / UTF-16LE, hex, base64. */
const NEEDLES = [KEY, KEY_DEFAULT].flatMap((k, i) => [
  { name: `khoá ${i} utf8`, bytes: Buffer.from(k, 'utf8') },
  { name: `khoá ${i} utf16le`, bytes: Buffer.from(k, 'utf16le') },
  { name: `khoá ${i} hex`, bytes: Buffer.from(Buffer.from(k).toString('hex'), 'utf8') },
  { name: `khoá ${i} base64`, bytes: Buffer.from(Buffer.from(k).toString('base64'), 'utf8') },
]);

/** Tên các dạng khoá có trong `buf` (rỗng = sạch). */
const hits = (buf: Buffer): string[] => NEEDLES.filter((n) => buf.includes(n.bytes)).map((n) => n.name);

/** Quét mọi file dưới `dir`; trả file thấy khoá (tên file + dạng, không nội dung) và danh sách file đã đọc. */
function scanDir(dir: string): { found: string[]; read: string[] } {
  const found: string[] = [];
  const read: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    const rel = path.relative(dir, file);
    let buf: Buffer;
    try {
      buf = fs.readFileSync(file);
    } catch (err) {
      // File Chromium còn bị khoá sau khi đóng app: bỏ qua, nhưng DB và log phải đọc được (kiểm ở dưới).
      if (['EBUSY', 'EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')) continue;
      throw err;
    }
    read.push(rel);
    for (const h of hits(buf)) found.push(`${rel}: ${h}`);
  }
  return { found, read };
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree + check thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });

test.afterAll(cleanupTmp);

test('AC-12-17, INV-12: workflow có bước decide với Jev giả + khoá giả → Jev nhận đúng khoá, rẽ đúng nhánh; DB, log, gói chẩn đoán, env process engine sinh ra không có khoá', async () => {
  const jev = await fakeJev();
  const p = repoWithRemote('aidev jev key ', {
    '.aidev/workflows/phan-loai.yaml': WORKFLOW,
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  envdump: { run: "node tools/dump-env.mjs", timeout: 60 }\n',
    'tools/dump-env.mjs': DUMP_SCRIPT,
    'README.md': '# e2e\n',
  });
  const dumpFile = path.join(os.tmpdir(), DUMP);
  const home = tmp('aidev jev key home ');
  const { app, win } = await launch({ AIDEV_HOME: home, AIDEV_E2E_JEV_URL: jev.origin, [KEY_ENV]: KEY, TYPESAFE_API_KEY: KEY_DEFAULT });
  try {
    const projectId = await prepare(win, p.repo, ['assistant'], { decisions: { keyEnv: KEY_ENV } });
    await call(win, 'project.update', { projectId, settings: { decisions: { mode: 'on' } } });

    // Trạng thái khoá đi qua `GET /v1/models` của adapter thật với khoá của biến đã cấu hình (F14 R2).
    const status = await call<{ key: string; keyEnv: string }>(win, 'decisions.status', {});
    expect(status).toMatchObject({ key: 'ok', keyEnv: KEY_ENV });
    expect(JSON.stringify(status).includes(KEY)).toBe(false);

    // Session mới từ UI: tin cậy workflow của project trong hộp thoại (F12 R2d), nhập yêu cầu, Bắt đầu.
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: new RegExp(TITLE) }).check();
    await dlg.getByRole('button', { name: 'Xem và tin cậy workflow' }).click();
    const trust = win.getByRole('dialog', { name: 'Tin cậy workflow' });
    await trust.getByRole('checkbox', { name: /Tôi đã đọc hết/ }).check();
    await trust.getByRole('button', { name: 'Tin cậy workflow này' }).click();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
    const start = dlg.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();

    await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(1);
    const [sessionId] = await sessionIds(win, projectId);
    await expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId })).state, { timeout: 120_000 }).toBe('succeeded');
    // Jev tự quyết `docs` (0.97 ≥ 0.85) → `when` chạy bước check.
    expect(await stepStates(win, sessionId ?? '')).toEqual({ kind: 'passed', env: 'passed' });
    const decisions = await call<{ items: { source: string; label: string | null; model: string | null }[] }>(win, 'decisions.list', { sessionId });
    expect(decisions.items).toMatchObject([{ source: 'jev', label: 'docs', model: 'jev-1.14.0' }]);
    // Mọi request tới Jev giả mang đúng khoá của biến đã cấu hình; có đúng một lần hỏi.
    expect(jev.seen.every((s) => s.authOk)).toBe(true);
    expect(jev.seen.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual(['/v1/systemone']);

    // Env của process bước check (allowlist 02 §5): có PATH, không có hai biến khoá, không giá trị nào chứa khoá.
    expect(fs.existsSync(dumpFile), 'bước check không ghi được env').toBe(true);
    const dumpRaw = fs.readFileSync(dumpFile);
    const env = JSON.parse(dumpRaw.toString('utf8')) as Record<string, string>;
    const names = Object.keys(env).map((k) => k.toUpperCase());
    expect(names).toContain('PATH');
    expect(names.filter((n) => n === KEY_ENV || n === 'TYPESAFE_API_KEY' || n.startsWith('AIDEV_'))).toEqual([]);
    expect(hits(dumpRaw)).toEqual([]);

    // Gói chẩn đoán: không có khoá; vẫn ghi tên biến khoá đang dùng.
    const exported = await call<{ path: string }>(win, 'diagnostics.export', { targetDir: tmp('aidev jev diag ') });
    const files = unzip(fs.readFileSync(exported.path));
    const bundleHits = [...files].flatMap(([name, buf]) => hits(buf).map((h) => `${name}: ${h}`));
    expect(bundleHits).toEqual([]);
    expect(JSON.parse(files.get('settings.json')?.toString('utf8') ?? '{}')).toHaveProperty('decisions.keyEnv', KEY_ENV);
  } finally {
    await app.close();
    jev.close();
    fs.rmSync(dumpFile, { force: true });
  }

  // Sau khi đóng app (DB, WAL, log đã ghi xong): mọi file trong <AIDEV_HOME>.
  const { found, read } = scanDir(home);
  expect(found).toEqual([]);
  expect(read).toContain('aidev.db');
  expect(read.some((f) => /^logs[\\/](engine|main)-\d{8}\.log$/.test(f)), `không thấy log trong ${home}`).toBe(true);
});
