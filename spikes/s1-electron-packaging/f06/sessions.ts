// F06 R17 — file phiên SDK: ghi ở đâu với persistSession true/false; sessionStore có lưu được trong <AIDEV_HOME>
// không; xoá an toàn chỉ các sdkSessionId do aidev tạo. Chỉ đụng thư mục project của cwd tạm do script này tạo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deleteSession, listSessions } from '@anthropic-ai/claude-agent-sdk';
import type { SessionKey, SessionStore, SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, report, run, tempDir } from './lib.ts';

const PRESET = { type: 'preset', preset: 'claude_code', excludeDynamicSections: true } as const;
const CONFIG_DIR = process.env['CLAUDE_CONFIG_DIR'] ?? path.join(os.homedir(), '.claude');

/** Claude Code mã hoá cwd thành tên thư mục project: mọi ký tự không phải chữ/số → '-'. */
function projectDir(cwd: string, configDir = CONFIG_DIR): string {
  return path.join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
}

function tree(dir: string): string[] {
  if (!fs.existsSync(dir)) return ['(không có thư mục)'];
  return fs.readdirSync(dir, { recursive: true }).map(String);
}

/** SessionStore tối thiểu ghi JSONL trong <AIDEV_HOME>/claude-sessions (một file mỗi phiên). */
function fileStore(root: string, stats: { appends: number; loads: number }): SessionStore {
  const file = (k: SessionKey): string => path.join(root, k.projectKey, `${k.sessionId}${k.subpath ? `.${k.subpath.replace(/[\\/]/g, '_')}` : ''}.jsonl`);
  return {
    async append(k, entries) {
      stats.appends++;
      fs.mkdirSync(path.dirname(file(k)), { recursive: true });
      fs.appendFileSync(file(k), entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
    },
    async load(k) {
      stats.loads++;
      if (!fs.existsSync(file(k))) return null;
      return fs.readFileSync(file(k), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as SessionStoreEntry);
    },
    async delete(k) {
      fs.rmSync(file(k), { force: true });
    },
  };
}

async function persistence(): Promise<Record<string, unknown>> {
  const off = tempDir('sess-off');
  await run('persist=false', 'Reply only OK.', baseOptions(off, { tools: [], systemPrompt: PRESET }));
  const offNoMem = tempDir('sess-off-nomem');
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
  await run('persist=false, no auto-memory', 'Reply only OK.', baseOptions(offNoMem, { tools: [], systemPrompt: PRESET, env }));
  const on = tempDir('sess-on');
  const s1 = await run('persist=true #1', 'Remember codeword ZEBRA-42. Reply only OK.', baseOptions(on, { tools: [], persistSession: true }));
  const s2 = await run('persist=true #2', 'Reply only OK.', baseOptions(on, { tools: [], persistSession: true }));
  const before = (await listSessions({ dir: on })).map((s) => s.sessionId);
  await deleteSession(s1.sessionId, { dir: on });
  const after = (await listSessions({ dir: on })).map((s) => s.sessionId);
  const res = {
    persistFalse: { projectDir: projectDir(off), files: tree(projectDir(off)) },
    persistFalseNoAutoMemory: { files: tree(projectDir(offNoMem)) },
    persistTrue: { projectDir: projectDir(on), ids: [s1.sessionId, s2.sessionId], filesBeforeDelete: before, listAfterDeleteS1: after, filesAfter: tree(projectDir(on)) },
  };
  for (const d of [off, offNoMem, on]) fs.rmSync(projectDir(d), { recursive: true, force: true });
  return res;
}

async function storeInAidevHome(): Promise<Record<string, unknown>> {
  const aidevHome = tempDir('aidev-home');
  const stats = { appends: 0, loads: 0 };
  const store = fileStore(path.join(aidevHome, 'claude-sessions'), stats);
  const cwd = tempDir('sess-store');
  const s1 = await run('store #1', 'Remember codeword ZEBRA-42. Reply only OK.', baseOptions(cwd, { tools: [], persistSession: true, sessionStore: store }));
  const localAfterRun = tree(projectDir(cwd));
  // Xoá bản cục bộ, resume chỉ từ store (SDK materialize ra file tạm).
  fs.rmSync(projectDir(cwd), { recursive: true, force: true });
  const s2 = await run('store resume', 'What is the codeword? Reply only the codeword.', baseOptions(cwd, { tools: [], persistSession: true, sessionStore: store, resume: s1.sessionId }));
  const localAfterResume = tree(projectDir(cwd));
  const storeFiles = tree(path.join(aidevHome, 'claude-sessions'));
  await deleteSession(s1.sessionId, { dir: cwd, sessionStore: store });
  const storeAfterDelete = tree(path.join(aidevHome, 'claude-sessions'));
  fs.rmSync(projectDir(cwd), { recursive: true, force: true });
  let persistFalseWithStore = 'ok';
  const s3 = await run('store + persist=false', 'Reply only OK.', baseOptions(cwd, { tools: [], persistSession: false, sessionStore: store }));
  if (s3.error) persistFalseWithStore = s3.error.slice(0, 200);
  fs.rmSync(projectDir(cwd), { recursive: true, force: true });
  return {
    stats, localAfterRun, resume: { sameSession: s2.sessionId === s1.sessionId, answer: s2.result, error: s2.error ?? null },
    localAfterResume, storeFiles, storeAfterDelete, persistFalseWithStore,
  };
}

async function configDirInAidevHome(): Promise<Record<string, unknown>> {
  const cfg = path.join(tempDir('aidev-home-cfg'), 'claude');
  const cwd = tempDir('sess-cfg');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: cfg, CLAUDE_SECURESTORAGE_CONFIG_DIR: CONFIG_DIR };
  const s = await run('CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude', 'Reply only OK.', baseOptions(cwd, { tools: [], persistSession: true, env }));
  return { ok: s.subtype === 'success', error: s.error?.slice(0, 200) ?? null, sessionFileInAidevHome: tree(projectDir(cwd, cfg)), defaultDir: tree(projectDir(cwd)) };
}

report('sessions', { persistence: await persistence(), store: await storeInAidevHome(), configDir: await configDirInAidevHome() });
