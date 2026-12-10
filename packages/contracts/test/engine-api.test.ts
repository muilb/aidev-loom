import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  APP_BUDGET_CAP,
  AppSettingsSchema,
  TREE_BUDGET_CAP,
  DEFAULT_CHAT_BUDGET,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  SettingsPatchSchema,
  apiEndpoint,
  apiKind,
  zodFieldErrors,
  type ApiInput,
  type ApiOutput,
  type EngineApi,
} from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';

/** Duyệt cây schema zod v4; trả đường dẫn các object KHÔNG strict. */
function nonStrictObjects(schema: z.ZodType, path: string, seen = new Set<unknown>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
  const walk = (s: unknown, p: string) => nonStrictObjects(s as z.ZodType, p, seen);
  switch (def.type) {
    case 'object': {
      const catchall = def['catchall'] as { _zod: { def: { type: string } } } | undefined;
      const own = catchall?._zod.def.type === 'never' ? [] : [path];
      const shape = def['shape'] as Record<string, unknown>;
      return [...own, ...Object.entries(shape).flatMap(([k, v]) => walk(v, `${path}.${k}`))];
    }
    case 'optional':
    case 'nullable':
    case 'default':
    case 'readonly':
    case 'nonoptional':
      return walk(def['innerType'], path);
    case 'array':
      return walk(def['element'], `${path}[]`);
    case 'union':
      return (def['options'] as unknown[]).flatMap((o, i) => walk(o, `${path}|${i}`));
    case 'record':
      return walk(def['valueType'], `${path}{}`);
    case 'pipe':
      return [...walk(def['in'], path), ...walk(def['out'], path)];
    default:
      return [];
  }
}

describe('EngineApi (02 §11)', () => {
  it('đủ command / query Phase 1 (F04 T-04-02, T-04-03; 02 §11)', () => {
    const commands = [
      'session.create', 'session.cancel', 'session.cancelTurn', 'session.rename', 'session.pin', 'session.archive',
      'input.submit', 'chat.setAgent', 'project.register', 'project.update', 'project.remove', 'project.trust',
      'settings.update', 'agent.testModel', 'diagnostics.export',
    ];
    const queries = [
      'session.get', 'session.transcript', 'session.events', 'session.tree', 'chat.list', 'project.files',
      'projects.list', 'projects.health', 'project.trustInfo', 'settings.get', 'providers.status', 'agents.resolve', 'isolation.status',
      'workflow.list', 'workflow.get', 'workflow.preview', 'approvals.pending', 'ping',
    ];
    for (const c of commands) expect(apiKind(c), c).toBe('command');
    for (const q of queries) expect(apiKind(q), q).toBe('query');
    expect(apiKind('nope')).toBeUndefined();
    expect(apiKind('toString')).toBeUndefined();
    expect(apiEndpoint('ping')).toBeDefined();
    expect(apiEndpoint('constructor')).toBeUndefined();
  });

  it('không tên nào vừa là command vừa là query', () => {
    const c = Object.keys(ENGINE_COMMANDS);
    expect(Object.keys(ENGINE_QUERIES).filter((q) => c.includes(q))).toEqual([]);
  });

  it('02 §11: mọi object trong input là .strict() (key lạ → invalid_input)', () => {
    const all = { ...ENGINE_COMMANDS, ...ENGINE_QUERIES };
    // kiểm chính bộ duyệt: object thường (không strict) lồng sâu phải bị bắt
    expect(nonStrictObjects(z.strictObject({ a: z.array(z.object({ b: z.string() }).optional()) }), 'x')).toEqual(['x.a[]']);
    const bad = Object.entries(all).flatMap(([name, ep]) => nonStrictObjects(ep.input, name));
    expect(bad).toEqual([]);
  });

  it('AC-12-04: settings.update với key lạ → lỗi invalid_input', () => {
    const r = SettingsPatchSchema.safeParse({ general: { language: 'ja', fontSize: 14 } });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error)).toEqual({ 'general.fontSize': 'unknown' });
    expect(SettingsPatchSchema.safeParse({ theme: 'dark' }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ ui: { lastScreen: 'sessions', foo: 1 } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ agents: { roles: { assistant: { chain: [{ provider: 'claude', model: 'sonnet', x: 1 }] } } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ general: { language: 'ja' } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({}).success).toBe(false);
  });

  it('AC-12-05: maxParallel 0 hoặc 9 bị từ chối', () => {
    for (const v of [0, 9]) expect(SettingsPatchSchema.safeParse({ limits: { maxParallel: v } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ limits: { maxParallel: 8, maxPerProject: 1 } }).success).toBe(true);
  });

  it('Phase 1: budget khoá (không sửa qua settings.update); giá trị mặc định 02 §14.2', () => {
    expect(SettingsPatchSchema.safeParse({ budget: { chat: DEFAULT_CHAT_BUDGET } }).success).toBe(false);
    expect(DEFAULT_CHAT_BUDGET).toEqual({ tokens: 300_000, turns: 40, minutes: null });
    expect(APP_BUDGET_CAP).toEqual({ tokens: 2_000_000, turns: 200, minutes: 240 });
    expect(TREE_BUDGET_CAP).toEqual({ tokens: 20_000_000, turns: 2_000 });
    const budget = { chat: DEFAULT_CHAT_BUDGET, session: APP_BUDGET_CAP, tree: TREE_BUDGET_CAP };
    expect(AppSettingsSchema.shape.budget.safeParse(budget).success).toBe(true);
    expect(AppSettingsSchema.shape.budget.safeParse({ ...budget, tree: { ...TREE_BUDGET_CAP, minutes: 10 } }).success).toBe(false);
  });

  it('AC-12-01: project.register lỗi gốc repo trả được đường dẫn gốc trong details', () => {
    const reg = ENGINE_COMMANDS['project.register'].input;
    expect(reg.safeParse({ path: 'D:\\Work\\My Repos\\web shop' }).success).toBe(true);
    expect(reg.safeParse({ path: '' }).success).toBe(false);
  });

  it('project.files: limit ≤ 50, prefix mặc định rỗng (F04 R4)', () => {
    const s = ENGINE_QUERIES['project.files'].input;
    expect(s.parse({ projectId: PID })).toEqual({ projectId: PID, prefix: '', limit: 50 });
    expect(s.safeParse({ projectId: PID, limit: 51 }).success).toBe(false);
  });

  it('ping trả {pong, apiVersion}', () => {
    expect(ENGINE_QUERIES.ping.output.safeParse({ pong: true, apiVersion: 1 }).success).toBe(true);
    expect(ENGINE_QUERIES.ping.input.safeParse({ x: 1 }).success).toBe(false);
  });

  it('kiểu EngineApi suy ra từ schema', async () => {
    const api: EngineApi = {
      call: async (name) => (name === 'ping' ? { pong: true, apiVersion: 1 } : undefined) as never,
      subscribe: () => () => undefined,
    };
    const out: ApiOutput<'ping'> = await api.call('ping', {});
    const input: ApiInput<'chat.setAgent'> = { sessionId: PID, provider: 'claude', model: 'opus' };
    expect(out.pong).toBe(true);
    expect(input.model).toBe('opus');
  });
});
