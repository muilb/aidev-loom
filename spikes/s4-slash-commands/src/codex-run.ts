// Spike S4 — Codex: có cơ chế tương đương slash command / skill / CLAUDE.md không (AGENTS.md, .agents/skills).
import { Codex, type ThreadEvent } from '@openai/codex-sdk';
import type { RunRecord } from './claude-run.ts';
import { agentEnv } from './env.ts';
import { scrub, type Fixture } from './fixture.ts';
import type { Scenario } from './scenarios.ts';

function observe(ev: ThreadEvent, r: RunRecord): void {
  if (ev.type === 'item.completed') {
    if (ev.item.type === 'agent_message') r.resultText = scrub(ev.item.text).slice(0, 200);
    else if (ev.item.type === 'command_execution') r.toolUses.push(`cmd:${scrub(ev.item.command).slice(0, 60)}`);
    else r.toolUses.push(ev.item.type);
  } else if (ev.type === 'turn.completed') {
    r.outcome = 'turn.completed';
    r.tokens = { input: ev.usage.input_tokens, output: ev.usage.output_tokens, cacheRead: ev.usage.cached_input_tokens, cacheWrite: ev.usage.cache_write_input_tokens ?? 0 };
  } else if (ev.type === 'turn.failed') {
    r.outcome = 'turn.failed';
    r.error = scrub(ev.error.message).slice(0, 300);
  }
}

export async function runCodex(s: Scenario, fx: Fixture): Promise<RunRecord> {
  const r: RunRecord = {
    scenario: s.id, provider: 'codex', outcome: 'none', hit: null, resultText: '', toolUses: [], skillCalls: [], denied: [], hookEvents: [], engineHookSeen: [],
    sideEffects: {}, durationMs: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0,
  };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 180_000);
  const started = Date.now();
  try {
    const codex = new Codex({ env: agentEnv(), config: { sandbox_mode: 'read-only', approval_policy: 'never' } });
    const thread = codex.startThread({
      workingDirectory: fx.dir, model: process.env['S4_CODEX_MODEL'] ?? 'gpt-6-luna', sandboxMode: 'read-only',
      approvalPolicy: 'never', networkAccessEnabled: false, webSearchMode: 'disabled', modelReasoningEffort: 'low',
    });
    const { events } = await thread.runStreamed(s.prompt, { signal: ac.signal });
    for await (const ev of events) observe(ev, r);
  } catch (e) {
    r.error = [r.error, scrub(e instanceof Error ? e.message : String(e)).slice(-300)].filter(Boolean).join('\n');
  } finally {
    clearTimeout(timer);
  }
  r.durationMs = Date.now() - started;
  r.sideEffects = fx.sideEffects();
  r.hit = s.expect ? r.resultText.includes(s.expect) : null;
  return r;
}
