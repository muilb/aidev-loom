// T-13-21: contract F13 Phase 2 (plan F13 §4, §6): API Audit, topic `audit`, payload theo loại event, khoá
// `retention.purgeTranscripts`.
import { describe, expect, it } from 'vitest';
import {
  AgentHandoffPayloadSchema,
  AuditJobEventSchema,
  BREAK_REASONS,
  BaseConflictPayloadSchema,
  CHECK_LIMITS,
  CLEANUP_KINDS,
  CheckResultPayloadSchema,
  DEFAULT_RETENTION_SETTINGS,
  DOMAIN_EVENT_PAYLOAD_SCHEMAS,
  DOMAIN_EVENT_TYPES,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  EVENT_PAYLOAD_MAX_BYTES,
  POLICY_RULES,
  PolicyResultPayloadSchema,
  RetentionSettingsSchema,
  SettingsPatchSchema,
  ToolBlockedPayloadSchema,
  TopicSchema,
  domainEventPayloadSchema,
  topicEventSchema,
  utf8Bytes,
  type DomainEventPayloads,
} from '../src/index.ts';

const ID = '01HZZZZZZZZZZZZZZZZZZZZZZZ';

describe('API Audit F13 (plan F13 §4)', () => {
  it('đủ 3 query và 4 command; input strict, limit audit.list ≤ 200 (INV-11)', () => {
    expect(Object.keys(ENGINE_QUERIES)).toEqual(expect.arrayContaining(['audit.list', 'usage.report', 'data.cleanupPreview']));
    expect(Object.keys(ENGINE_COMMANDS)).toEqual(expect.arrayContaining(['audit.verify', 'audit.export', 'audit.cancel', 'data.cleanup']));
    const list = ENGINE_QUERIES['audit.list'].input;
    expect(list.parse({})).toEqual({ filter: {}, limit: 50 });
    expect(list.safeParse({ limit: 201 }).success).toBe(false);
    expect(list.safeParse({ filter: { bogus: 1 } }).success).toBe(false);
    expect(ENGINE_COMMANDS['audit.verify'].input.safeParse({ x: 1 }).success).toBe(false);
  });

  it('bộ lọc: actor `agent` = mọi agent, loại phải thuộc danh sách đóng, from ≤ to', () => {
    const list = ENGINE_QUERIES['audit.list'].input;
    expect(list.safeParse({ filter: { actor: 'agent', types: ['decision_made', 'decision_escalated'] } }).success).toBe(true);
    expect(list.safeParse({ filter: { actor: 'agent:reviewer' } }).success).toBe(true);
    expect(list.safeParse({ filter: { types: ['bogus'] } }).success).toBe(false);
    expect(list.safeParse({ filter: { from: 10, to: 5 } }).success).toBe(false);
  });

  it('dòng Audit có session (seq, tiêu đề, project) hoặc null', () => {
    const page = ENGINE_QUERIES['audit.list'].output;
    const ev = { id: 1, ts: 1, sessionId: null, type: 'settings_changed', actor: 'user', payload: {} };
    expect(page.safeParse({ items: [{ ...ev, session: null }], nextCursor: null }).success).toBe(true);
    expect(page.safeParse({ items: [{ ...ev, session: { seq: 3, title: 'x', projectId: ID } }], nextCursor: null }).success).toBe(true);
    expect(page.safeParse({ items: [ev], nextCursor: null }).success).toBe(false);
  });

  it('usage.report: groupBy cố định, khoảng hợp lệ; Jev đủ bốn nguồn, Memory có tỉ lệ', () => {
    const input = ENGINE_QUERIES['usage.report'].input;
    expect(input.safeParse({ groupBy: 'day', range: { from: 1, to: 2 } }).success).toBe(true);
    expect(input.safeParse({ groupBy: 'week', range: { from: 1, to: 2 } }).success).toBe(false);
    expect(input.safeParse({ groupBy: 'day', range: { from: 3, to: 2 } }).success).toBe(false);
    const day = 24 * 60 * 60 * 1000;
    expect(input.safeParse({ groupBy: 'day', range: { from: 0, to: 366 * day } }).success).toBe(true);
    expect(input.safeParse({ groupBy: 'day', range: { from: 0, to: 367 * day } }).success).toBe(false);
    expect(input.safeParse({ groupBy: 'project', range: { from: 0, to: 3000 * day } }).success).toBe(true);
    const row = { key: 'p', turns: 2, budgetTokens: 10, input: 5, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: null, turnsWithoutCost: 2 };
    const report = {
      rows: [row],
      total: row,
      jev: { byPoint: [{ point: 'review.same_finding', calls: 1, inputTokens: 9, sources: { jev: 1, human: 0, default: 0, memo: 0 }, p50Ms: 5, p95Ms: 7 }] },
      memory: { injectTokensEst: 1, readTokensEst: 0, consolidateTokens: 0, decisionTokens: 0, shareOfBudgetTokens: 0.1 },
    };
    const out = ENGINE_QUERIES['usage.report'].output;
    expect(out.safeParse(report).success).toBe(true);
    expect(out.safeParse({ ...report, memory: { ...report.memory, shareOfBudgetTokens: 2 } }).success).toBe(false);
  });

  it('audit.verify: đủ 7 lý do gãy chuỗi (Q8 của plan F13)', () => {
    expect(BREAK_REASONS).toEqual([
      'chain_broken', 'hash_mismatch', 'mac_mismatch', 'unknown_key', 'key_mismatch', 'rotation_invalid', 'anchor_mismatch',
    ]);
  });

  it('audit.export: đường dẫn tuyệt đối, mặc định không kèm transcript', () => {
    const input = ENGINE_COMMANDS['audit.export'].input;
    expect(input.parse({ path: 'C:\\Users\\a\\aidev-audit.jsonl' })).toEqual({ filter: {}, path: 'C:\\Users\\a\\aidev-audit.jsonl', includeTranscripts: false });
    expect(input.safeParse({ path: '/tmp/a.jsonl', includeTranscripts: true }).success).toBe(true);
    expect(input.safeParse({ path: '\\\\server\\share\\a.jsonl' }).success).toBe(true);
    expect(input.safeParse({ path: '\\\\server' }).success).toBe(false);
    expect(input.safeParse({ path: 'audit.jsonl' }).success).toBe(false);
  });

  it('AC-12-34 (contract): xem trước "Dọn ngay" theo loại, dọn theo planId; ba loại của F13 R9', () => {
    expect(CLEANUP_KINDS).toEqual(['transcript_gzip', 'transcript_purge', 'sdk_session', 'attachments']);
    const preview = { planId: ID, expiresAt: 5, kinds: [{ kind: 'transcript_purge', items: 3, bytes: 900 }] };
    expect(ENGINE_QUERIES['data.cleanupPreview'].output.safeParse(preview).success).toBe(true);
    expect(ENGINE_COMMANDS['data.cleanup'].input.safeParse({ planId: ID }).success).toBe(true);
    expect(ENGINE_COMMANDS['data.cleanup'].output.parse({ jobId: ID })).toEqual({ jobId: ID });
    expect(domainEventPayloadSchema('data_cleanup')?.safeParse({ kind: 'sdk_session', items: 2, bytes: 10 }).success).toBe(true);
  });
});

describe('topic `audit` (Q2 của plan F13)', () => {
  const base = { type: 'job', jobId: ID, progress: { done: 1, total: 2 } };

  it('là topic phải đăng ký; event job đúng loại kết quả', () => {
    expect(TopicSchema.safeParse('audit').success).toBe(true);
    const schema = topicEventSchema('audit');
    expect(schema.safeParse({ ...base, kind: 'verify', state: 'running' }).success).toBe(true);
    const ok = { status: 'ok', count: 2, lastId: 2, macUnverified: 0 };
    expect(schema.safeParse({ ...base, kind: 'verify', state: 'done', result: ok }).success).toBe(true);
    expect(schema.safeParse({ ...base, kind: 'export', state: 'done', result: ok }).success).toBe(false);
    const broken = { status: 'broken', count: 1, brokenAt: 7, reason: 'anchor_mismatch' };
    expect(AuditJobEventSchema.safeParse({ ...base, kind: 'verify', state: 'done', result: broken }).success).toBe(true);
    const exported = { path: 'D:/x.jsonl', count: 3, bytes: 40, auditRecorded: false };
    expect(schema.safeParse({ ...base, kind: 'export', state: 'done', result: exported }).success).toBe(true);
    expect(schema.safeParse({ ...base, kind: 'cleanup', state: 'done', result: { kinds: [] } }).success).toBe(true);
  });

  it('done phải có kết quả, failed phải có lỗi; cancelled không cần', () => {
    const schema = topicEventSchema('audit');
    expect(schema.safeParse({ ...base, kind: 'verify', state: 'done' }).success).toBe(false);
    expect(schema.safeParse({ ...base, kind: 'cleanup', state: 'failed' }).success).toBe(false);
    expect(schema.safeParse({ ...base, kind: 'cleanup', state: 'failed', error: { code: 'internal', message: 'x' } }).success).toBe(true);
    expect(schema.safeParse({ ...base, kind: 'export', state: 'cancelled' }).success).toBe(true);
  });
});

describe('payload theo loại event (F13 R1)', () => {
  it('danh sách đóng có memory_consolidate_skipped; mọi khoá của map thuộc danh sách đóng', () => {
    expect(DOMAIN_EVENT_TYPES).toContain('memory_consolidate_skipped');
    for (const t of Object.keys(DOMAIN_EVENT_PAYLOAD_SCHEMAS)) expect(DOMAIN_EVENT_TYPES).toContain(t);
    expect(domainEventPayloadSchema('session_created')).toBeUndefined();
    // Loại có schema ở feature chủ chưa vào main: không khai lại ở đây (review #172).
    expect(domainEventPayloadSchema('finding_dismissed')).toBeUndefined();
    // Loại của feature chủ đã vào main: dùng đúng schema đó.
    expect(domainEventPayloadSchema('tool_blocked')).toBe(ToolBlockedPayloadSchema);
    expect(domainEventPayloadSchema('agent_handoff')).toBe(AgentHandoffPayloadSchema);
    expect(domainEventPayloadSchema('base_conflict')).toBe(BaseConflictPayloadSchema);
    // kernel/runner/agent-gateway.ts ghi tool_blocked {stepRunId, tool, rule, reason}.
    const blocked = { stepRunId: ID, tool: 'Bash', rule: 'permission', reason: 'denied' };
    expect(domainEventPayloadSchema('tool_blocked')?.safeParse(blocked).success).toBe(true);
  });

  it('T-13-24: `check_result` chỉ có số liệu; dòng dài nhất vẫn ≤ 8 KB; kèm output, finding hay đường dẫn thì bị từ chối', () => {
    expect(domainEventPayloadSchema('check_result')).toBe(CheckResultPayloadSchema);
    const one = { name: 'unit', status: 'failed', exitCode: 1, durationMs: 12, cached: false, flaky: false, findings: 2 } as const;
    const p: DomainEventPayloads['check_result'] = { stepRunId: ID, stepId: 'test', checkedSha: 'a'.repeat(40), status: 'failed', results: [one] };
    expect(CheckResultPayloadSchema.safeParse(p).success).toBe(true);
    for (const extra of [{ summary: 'x' }, { outputPath: 'C:/x.log' }, { findings: [{ message: 'x' }] }, { run: 'npm test' }]) {
      expect(CheckResultPayloadSchema.safeParse({ ...p, results: [{ ...one, ...extra }] }).success).toBe(false);
    }
    expect(CheckResultPayloadSchema.safeParse({ ...p, results: [] }).success).toBe(false);
    const longest = { ...one, name: 'n'.repeat(40), status: 'cancelled', exitCode: Number.MIN_SAFE_INTEGER, durationMs: Number.MAX_SAFE_INTEGER, reason: 'output_limit', findings: 200 };
    const max = { ...p, stepId: `s${'t'.repeat(63)}`, checkedSha: 'a'.repeat(64), results: Array.from({ length: CHECK_LIMITS.maxPerStep }, () => longest) };
    expect(CheckResultPayloadSchema.safeParse({ ...max, stepId: 'test' }).success).toBe(true);
    expect(utf8Bytes(JSON.stringify(max))).toBeLessThan(EVENT_PAYLOAD_MAX_BYTES);
  });

  it('T-13-24: `policy_result` chỉ có số vi phạm và tên quy tắc; `status` khớp số vi phạm', () => {
    expect(domainEventPayloadSchema('policy_result')).toBe(PolicyResultPayloadSchema);
    const base = { stepRunId: ID, stepId: 'policy', checkedSha: 'b'.repeat(40) };
    const found: DomainEventPayloads['policy_result'] = { ...base, status: 'violations', violations: 3, rules: ['protected_paths'] };
    const clean: DomainEventPayloads['policy_result'] = { ...base, status: 'passed', violations: 0, rules: [] };
    for (const p of [found, clean, { ...found, violations: 500, rules: [...POLICY_RULES] }]) expect(PolicyResultPayloadSchema.safeParse(p).success).toBe(true);
    for (const p of [
      { ...found, status: 'passed' }, { ...clean, status: 'violations' }, { ...found, rules: [] }, { ...found, rules: ['bogus'] }, { ...found, detail: 'x' },
    ]) expect(PolicyResultPayloadSchema.safeParse(p).success).toBe(false);
  });

  it('payload R1 nêu trường: đúng trường, thừa trường bị từ chối', () => {
    const budget = { tokens: 10, turns: 2, minutes: null };
    const changed: DomainEventPayloads['budget_changed'] = { from: budget, to: { ...budget, tokens: 20 }, reason: 'ask' };
    expect(domainEventPayloadSchema('budget_changed')?.safeParse(changed).success).toBe(true);
    expect(domainEventPayloadSchema('budget_changed')?.safeParse({ ...changed, reason: 'auto' }).success).toBe(false);
    const exported: DomainEventPayloads['audit_exported'] = { filter: { types: ['policy_override'] }, count: 5, includeTranscripts: false };
    expect(domainEventPayloadSchema('audit_exported')?.safeParse(exported).success).toBe(true);
    expect(domainEventPayloadSchema('memory_consolidate_skipped')?.safeParse({ reason: 'budget' }).success).toBe(true);
    expect(domainEventPayloadSchema('memory_consolidate_skipped')?.safeParse({ reason: 'budget', x: 1 }).success).toBe(false);
    const proof = 'a'.repeat(64);
    expect(domainEventPayloadSchema('key_rotated')?.safeParse({ fromKeyId: 'k1', toKeyId: 'k2', proof }).success).toBe(true);
    expect(domainEventPayloadSchema('chat_context_reset')?.safeParse({ stepRunId: ID, reason: 'provider_changed' }).success).toBe(true);
  });

  it('payload code Phase 1 đang ghi qua được map (review #172)', () => {
    // kernel/runner/agent-gateway.ts: agent_compacted kèm stepRunId, hai trường có thể null; agent_rate_limited kèm retryAt.
    const compacted = { stepRunId: ID, trigger: 'auto', preTokens: 180_000, postTokens: null, durationMs: null };
    expect(domainEventPayloadSchema('agent_compacted')?.safeParse(compacted).success).toBe(true);
    expect(domainEventPayloadSchema('agent_compacted')?.safeParse({ ...compacted, postTokens: 20_000, durationMs: 9000 }).success).toBe(true);
    const limited = { provider: 'claude', model: 'opus', waitMs: 5000, retryAt: 1_700_000_005_000 };
    expect(domainEventPayloadSchema('agent_rate_limited')?.safeParse(limited).success).toBe(true);
    // services/project: trust_granted kèm configSha; manage.ts: project_updated theo changes.
    expect(domainEventPayloadSchema('trust_granted')?.safeParse({ projectId: ID, commandsHash: 'b'.repeat(64), configSha: null }).success).toBe(true);
    const changes = { name: { before: 'a', after: 'b' }, baseBranch: { before: null, after: 'main' } };
    expect(domainEventPayloadSchema('project_updated')?.safeParse({ projectId: ID, changes }).success).toBe(true);
  });
});

describe('khoá settings retention.purgeTranscripts (F13 R9)', () => {
  it('mặc định tắt, 90 ngày; patch gửi cả hai khoá; days ≥ 7', () => {
    expect(DEFAULT_RETENTION_SETTINGS).toEqual({ purgeTranscripts: { enabled: false, days: 90 }, attachments: { days: 30 } });
    expect(SettingsPatchSchema.safeParse({ retention: { purgeTranscripts: { enabled: true, days: 30 } } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ retention: { purgeTranscripts: { enabled: true } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ retention: { purgeTranscripts: { enabled: true, days: 3 } } }).success).toBe(false);
  });

  it('F18 R19: số ngày giữ đính kèm gửi riêng được, từ 1 ngày; cài đặt lưu trước F18 không có mục này vẫn đọc được', () => {
    const ok = (days: number) => SettingsPatchSchema.safeParse({ retention: { attachments: { days } } }).success;
    expect([ok(1), ok(3650), ok(0), ok(3651)]).toEqual([true, true, false, false]);
    expect(RetentionSettingsSchema.safeParse({ purgeTranscripts: { enabled: false, days: 90 } }).success).toBe(true);
  });
});
