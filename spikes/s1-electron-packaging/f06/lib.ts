// Công cụ chung cho các phép đo F06 §4.3 (S1 mở rộng). Node thuần, Claude Agent SDK thật, model rẻ.
// Không chạy trong `pnpm test`; chạy tay: `pnpm --filter @aidev/spike-s1 run f06:<tên>`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { devClaudeExe } from '../src/binaries.ts';

export const SPIKE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODEL = process.env['AIDEV_SPIKE_CLAUDE_MODEL'] ?? 'haiku';
export const CLAUDE_EXE = devClaudeExe(path.join(SPIKE_ROOT, 'package.json'));

/**
 * Thư mục tạm riêng cho một lần đo (mô phỏng một worktree). Trả đường dẫn DÀI (`realpathSync.native`): với cwd dạng 8.3
 * (`C:\Users\ABC~1.XYZ\...`), Claude Code ghi phiên vào thư mục project mã hoá theo tên ngắn, còn
 * `getSessionMessages` / `deleteSession({ dir })` của SDK tìm theo tên dài → "Session … not found" (đo ngày 2026-12-09).
 */
export function tempDir(name: string, files: Record<string, string> = {}): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `aidev-f06-${name}-`)));
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
  return dir;
}

export function baseOptions(cwd: string, extra: Options = {}): Options {
  return {
    model: MODEL,
    cwd,
    settingSources: [],
    persistSession: false,
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev-spike-s1-f06/0.0.0' },
    ...extra,
  };
}

export interface CallUsage {
  id: string;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface RunSummary {
  label: string;
  ms: number;
  sessionId: string;
  subtype: string;
  numTurns: number;
  result: string;
  costUsd: number;
  calls: CallUsage[];
  totals: { input: number; cacheRead: number; cacheWrite: number; output: number };
  modelUsage: unknown;
  cacheRatio: number;
  other: SDKMessage[];
  error?: string;
}

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

/** cacheRead / (input + cacheRead + cacheWrite) — công thức F06 R14. */
export function cacheRatio(u: { input: number; cacheRead: number; cacheWrite: number }): number {
  const d = u.input + u.cacheRead + u.cacheWrite;
  return d ? Math.round((u.cacheRead / d) * 1000) / 1000 : 0;
}

function toCall(id: string, u: Usage): CallUsage {
  return {
    id,
    input: u.input_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    output: u.output_tokens ?? 0,
  };
}

export function emptySummary(label: string): RunSummary {
  return {
    label, ms: 0, sessionId: '', subtype: '', numTurns: 0, result: '', costUsd: 0, calls: [],
    totals: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, modelUsage: null, cacheRatio: 0, other: [],
  };
}

/** Ghi nhận một message vào summary (usage theo từng lần gọi API, result, các message khác). */
export function record(s: RunSummary, m: SDKMessage): void {
  if (m.type === 'assistant') {
    const msg = m.message as { id: string; usage?: Usage };
    if (msg.usage && !s.calls.some((c) => c.id === msg.id)) s.calls.push(toCall(msg.id, msg.usage));
  } else if (m.type === 'result') {
    s.sessionId = m.session_id;
    s.subtype = m.subtype;
    s.numTurns = m.num_turns;
    s.costUsd = m.total_cost_usd;
    s.modelUsage = m.modelUsage;
    s.result = m.subtype === 'success' ? m.result.slice(0, 200) : '';
    const u = m.usage as Usage;
    s.totals = { input: u.input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0 };
    s.cacheRatio = cacheRatio(s.totals);
  } else if (m.type === 'system' && m.subtype === 'init') {
    s.sessionId = m.session_id;
  } else if (m.type !== 'stream_event' && m.type !== 'user') {
    s.other.push(m);
  }
}

/** Chạy một query đến hết, trả tóm tắt usage. */
export async function run(label: string, prompt: string, options: Options): Promise<RunSummary> {
  const s = emptySummary(label);
  const t0 = performance.now();
  try {
    const q = query({ prompt, options });
    for await (const m of q) record(s, m);
  } catch (e) {
    s.error = e instanceof Error ? e.message : String(e);
  }
  s.ms = Math.round(performance.now() - t0);
  return s;
}

export function brief(s: RunSummary): Record<string, unknown> {
  return {
    label: s.label, ms: s.ms, subtype: s.subtype, numTurns: s.numTurns, costUsd: s.costUsd, cacheRatio: s.cacheRatio,
    totals: s.totals, firstCall: s.calls[0] ?? null, calls: s.calls.map((c) => [c.input, c.cacheRead, c.cacheWrite, c.output]),
    modelUsage: s.modelUsage, result: s.result, ...(s.error ? { error: s.error.slice(0, 300) } : {}),
  };
}

/** In JSON và lưu vào thư mục tạm (không commit — có đường dẫn máy). */
export function report(name: string, data: unknown): void {
  const file = path.join(os.tmpdir(), `aidev-f06-${name}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  console.log(JSON.stringify(data, null, 2));
  console.log(`→ ${file}`);
}
