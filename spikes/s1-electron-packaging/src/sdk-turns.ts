// Một lượt ngắn cho mỗi SDK + kiểm binary bằng `--version`. Chạy trong engine (utilityProcess).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { Codex } from '@openai/codex-sdk';
import { envWithPath } from './binaries.ts';
import type { BinaryPaths } from './binaries.ts';
import type { BinaryCheck, TurnResult } from './protocol.ts';

const PROMPT = 'Reply with exactly one word: pong';
const CLIP = 300;

function clip(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > CLIP ? `${t.slice(0, CLIP)}…` : t;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function checkBinary(name: BinaryCheck['name'], file: string, env: NodeJS.ProcessEnv): Promise<BinaryCheck> {
  const t0 = performance.now();
  const exists = fs.existsSync(file);
  return new Promise((resolve) => {
    if (!exists) {
      resolve({ name, path: file, exists, version: 'không thấy file', ok: false, ms: 0 });
      return;
    }
    execFile(file, ['--version'], { env, timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => {
      const ms = Math.round(performance.now() - t0);
      const out = clip(`${stdout}${stderr}`);
      resolve({ name, path: file, exists, version: err ? `${errText(err)} ${out}` : out, ok: !err, ms });
    });
  });
}

export async function runClaudeTurn(bins: BinaryPaths, model: string): Promise<TurnResult> {
  const t0 = performance.now();
  const stderr: string[] = [];
  try {
    let text = '';
    let cost = 0;
    const q = query({
      prompt: PROMPT,
      options: {
        model,
        maxTurns: 1,
        tools: [],
        settingSources: [],
        persistSession: false,
        cwd: os.tmpdir(),
        pathToClaudeCodeExecutable: bins.claudeExe,
        env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev-spike-s1/0.0.0' },
        stderr: (d) => stderr.push(d),
      },
    });
    for await (const m of q) {
      if (m.type === 'result') {
        if (m.subtype !== 'success') throw new Error(`result ${m.subtype}`);
        text = m.result;
        cost = m.total_cost_usd;
      }
    }
    const ms = Math.round(performance.now() - t0);
    return { sdk: 'claude-agent-sdk', ok: /pong/i.test(text), model, text: clip(text), ms, note: `cost≈$${cost.toFixed(5)}` };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    return { sdk: 'claude-agent-sdk', ok: false, model, text: clip(`${errText(e)} | ${stderr.join('')}`), ms };
  }
}

const AUTH_HINT = /401|unauthori[sz]ed|login|log in|not logged|auth/i;

export async function runCodexTurn(bins: BinaryPaths, model: string | undefined): Promise<TurnResult> {
  const t0 = performance.now();
  const label = model ?? '(mặc định của ~/.codex/config.toml)';
  try {
    const codex = new Codex({ codexPathOverride: bins.codexExe, env: envWithPath(process.env, bins.codexPathDirs) });
    const thread = codex.startThread({
      ...(model ? { model } : {}),
      workingDirectory: os.tmpdir(),
      skipGitRepoCheck: true,
      sandboxMode: 'read-only',
      approvalPolicy: 'never',
      modelReasoningEffort: 'low',
      webSearchMode: 'disabled',
    });
    const turn = await thread.run(PROMPT);
    const ms = Math.round(performance.now() - t0);
    const usage = turn.usage ? `in=${turn.usage.input_tokens} out=${turn.usage.output_tokens}` : 'usage=—';
    return { sdk: 'codex-sdk', ok: /pong/i.test(turn.finalResponse), model: label, text: clip(turn.finalResponse), ms, note: usage };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    const msg = errText(e);
    const note = AUTH_HINT.test(msg) ? 'đang chờ đăng nhập Codex' : undefined;
    return { sdk: 'codex-sdk', ok: false, model: label, text: clip(msg), ms, ...(note ? { note } : {}) };
  }
}
