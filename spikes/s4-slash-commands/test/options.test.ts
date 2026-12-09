// Spike S4 — test offline: fixture, plugin snapshot và ánh xạ kịch bản → option SDK (không gọi model).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeOptions, LOCKDOWN, READ_TOOLS } from '../src/claude-run.ts';
import { createFixture, FILES, type Fixture } from '../src/fixture.ts';
import { summarize } from '../src/measure.ts';
import { SCENARIOS, type Scenario } from '../src/scenarios.ts';

let fx: Fixture | undefined;
afterEach(() => {
  fx?.cleanup();
  fx = undefined;
});

const base: Scenario = { id: 't', provider: 'claude', prompt: '/hello x', reps: 1 };

describe('fixture', () => {
  it('repo có command, skill, CLAUDE.md, settings.json (hook + env + allow)', () => {
    fx = createFixture();
    for (const rel of Object.keys(FILES)) expect(fs.existsSync(path.join(fx.dir, rel))).toBe(true);
    const settings = JSON.parse(FILES['.claude/settings.json'] ?? '{}') as { hooks?: object; env?: object; permissions?: object };
    expect(settings.hooks).toBeDefined();
    expect(settings.env).toBeDefined();
    expect(fx.sideEffects()).toEqual({});
  });
  it('plugin snapshot chỉ có commands + skills + manifest, KHÔNG có settings/hook', () => {
    fx = createFixture();
    const p = fx.pluginDir;
    expect(fs.existsSync(path.join(p, '.claude-plugin/plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(p, 'commands/hello.md'))).toBe(true);
    expect(fs.existsSync(path.join(p, 'skills/greeter/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(p, 'hooks'))).toBe(false);
    expect(fs.existsSync(path.join(p, 'settings.json'))).toBe(false);
  });
});

describe('claudeOptions', () => {
  it('mặc định: không nạp settings nào, profile read-only, không MCP', () => {
    fx = createFixture();
    const o = claudeOptions(base, fx, new AbortController());
    expect(o.settingSources).toEqual([]);
    expect(o.tools).toEqual(READ_TOOLS);
    expect(o.allowedTools).toEqual(READ_TOOLS);
    expect(o.disallowedTools).toContain('Bash');
    expect(o.mcpServers).toEqual({});
    expect(o.permissionMode).toBe('dontAsk');
  });
  it('readonly+skill thêm tool Skill (option `skills` không tự thêm khi `tools` được chỉ định)', () => {
    fx = createFixture();
    const o = claudeOptions({ ...base, tools: 'readonly+skill', skills: 'all' }, fx, new AbortController());
    expect(o.tools).toEqual([...READ_TOOLS, 'Skill']);
    expect(o.skills).toBe('all');
  });
  it('cách khuyến nghị: plugin snapshot + managedSettings shell+hooks, settingSources rỗng', () => {
    fx = createFixture();
    const o = claudeOptions({ ...base, plugin: true, managed: 'shell+hooks', tools: 'write' }, fx, new AbortController());
    expect(o.settingSources).toEqual([]);
    expect(o.plugins).toEqual([{ type: 'local', path: fx.pluginDir, skipMcpDiscovery: true }]);
    expect(o.managedSettings).toEqual(LOCKDOWN['shell+hooks']);
    expect(o.disallowedTools).not.toContain('Bash');
  });
  it('engineDenyShell gắn hook PreToolUse cho Bash|PowerShell', () => {
    fx = createFixture();
    const o = claudeOptions({ ...base, engineDenyShell: true }, fx, new AbortController());
    expect(o.hooks?.PreToolUse?.[0]?.matcher).toBe('Bash|PowerShell');
  });
});

describe('scenarios / summarize', () => {
  it('id kịch bản là duy nhất', () => {
    const ids = SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('summarize gộp theo kịch bản', () => {
    const r = {
      scenario: 'a', provider: 'claude' as const, outcome: 'success', hit: true, resultText: 'x', toolUses: ['Skill'], skillCalls: ['{}'], denied: [],
      hookEvents: [], engineHookSeen: [], sideEffects: { 'out.txt': 'OK' }, durationMs: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.001,
    };
    const s = summarize([r, { ...r, hit: false }]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ scenario: 'a', n: 2, hits: 1, skillCalls: 2, sideEffects: ['out.txt=OK'], tokens: 4 });
  });
});
