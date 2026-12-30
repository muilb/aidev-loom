// Contract đề xuất `checks.yaml` (F08 R12–R16, T-08-24).
import { describe, expect, it } from 'vitest';
import {
  apiEndpoint, apiKind, CHECK_LIMITS, CHECKS_DRAFT_LIMITS, DOMAIN_EVENT_TYPES, domainEventPayloadSchema, ProjectChecksOutputSchema,
  ProjectSelfTestChecksInputSchema, utf8Bytes,
} from '../src/index.ts';

const projectId = '01J0000000000000000000000P';
const SHA = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const ok = (name: string, side: 'input' | 'output', v: unknown) => apiEndpoint(name)?.[side].safeParse(v).success;

describe('API đề xuất checks.yaml', () => {
  it('đăng ký đúng loại: dò và kiểm là query, lưu và dừng là command', () => {
    expect(['project.proposeChecks', 'project.checkDraft', 'project.writeChecksDraft', 'project.cancelSelfTest'].map(apiKind)).toEqual(['query', 'query', 'command', 'command']);
  });

  it('AC-08-16 (INV-21, hình dạng): chạy thử phải kèm cả hash và commit đã xác nhận; không gửi draft cùng checks', () => {
    const draft = { yaml: 'schema: aidev/checks@1\n', confirmedHash: HASH, configSha: SHA };
    const run = (v: object) => ProjectSelfTestChecksInputSchema.safeParse({ projectId, ...v }).success;
    expect(run({ draft })).toBe(true);
    expect(run({})).toBe(true);
    expect(run({ checks: ['unit'] })).toBe(true);
    expect(run({ draft: { yaml: draft.yaml, configSha: SHA } })).toBe(false);
    expect(run({ draft: { yaml: draft.yaml, confirmedHash: HASH } })).toBe(false);
    expect(run({ draft: { ...draft, trusted: true } })).toBe(false);
    expect(run({ draft, checks: ['unit'] })).toBe(false);
  });

  it('bản nháp ≤ 64 KB tính theo byte UTF-8', () => {
    const max = CHECKS_DRAFT_LIMITS.maxBytes;
    expect(ok('project.checkDraft', 'input', { projectId, yaml: 'x'.repeat(max) })).toBe(true);
    expect(ok('project.checkDraft', 'input', { projectId, yaml: 'ế'.repeat(max / 2) })).toBe(false);
  });

  it('project.checkDraft: có lỗi thì không có lệnh; lỗi có số dòng', () => {
    const cmd = { check: 'unit', field: 'run', command: 'pnpm test', repoScript: { file: 'package.json', name: 'test', text: 'vitest run' } };
    const errors = [{ line: 5, message: 'timeout: Expected number' }];
    expect(ok('project.checkDraft', 'output', { commands: [cmd], draftHash: HASH, errors: [] })).toBe(true);
    expect(ok('project.checkDraft', 'output', { commands: [], draftHash: HASH, errors })).toBe(true);
    expect(ok('project.checkDraft', 'output', { commands: [], draftHash: HASH, errors: [] })).toBe(true);
    expect(ok('project.checkDraft', 'output', { commands: [cmd], draftHash: HASH, errors })).toBe(false);
    expect(ok('project.checkDraft', 'output', { commands: [], draftHash: HASH, errors: [{ line: 0, message: 'x' }] })).toBe(false);
  });

  it('AC-08-15 (hình dạng): bản nháp có lệnh thì kèm được mọi thiết lập, cùng dạng với project.checks', () => {
    const file = {
      checks: [{ name: 'unit', run: 'pnpm test', setup: 'pnpm i', timeoutSec: 60, exclusive: 'db', continueOnFail: true, retryOnFlaky: 1 }],
      sharedCache: { npm_config_cache: 'npm' }, cacheDirs: ['node_modules'],
    };
    const commands = [{ check: 'unit', field: 'run', command: 'pnpm test' }];
    expect(ok('project.checkDraft', 'output', { commands, draftHash: HASH, errors: [], file })).toBe(true);
    expect(ok('project.checks', 'output', { configSha: SHA, problem: null, ...file })).toBe(true);
    expect(ok('project.checkDraft', 'output', { commands: [], draftHash: HASH, errors: [], file })).toBe(false);
    expect(ok('project.checkDraft', 'output', { commands, draftHash: HASH, errors: [], file: { ...file, env: {} } })).toBe(false);
  });

  it('project.proposeChecks: nguồn, ghi chú và hệ theo danh sách đóng', () => {
    const out = {
      configSha: SHA, yaml: 'schema: aidev/checks@1\n', notes: ['no_lockfile'], recognized: ['node'],
      sources: [{ check: 'unit', field: 'run', file: 'package.json', key: 'scripts.test' }, { check: 'unit', field: 'setup', file: 'package.json' }],
    };
    expect(ok('project.proposeChecks', 'output', out)).toBe(true);
    expect(ok('project.proposeChecks', 'output', { ...out, notes: ['khac'] })).toBe(false);
    expect(ok('project.proposeChecks', 'output', { ...out, recognized: ['make'] })).toBe(false);
  });

  it('project.writeChecksDraft: UI không gửi được đường dẫn, kết quả chỉ là .aidev/checks.yaml', () => {
    expect(ok('project.writeChecksDraft', 'input', { projectId, yaml: 'x', draftHash: HASH })).toBe(true);
    expect(ok('project.writeChecksDraft', 'input', { projectId, yaml: 'x' })).toBe(false);
    expect(ok('project.writeChecksDraft', 'input', { projectId, yaml: 'x', draftHash: HASH, path: 'khac.yaml' })).toBe(false);
    expect(ok('project.writeChecksDraft', 'output', { path: '.aidev/checks.yaml' })).toBe(true);
    expect(ok('project.writeChecksDraft', 'output', { path: 'khac.yaml' })).toBe(false);
  });

  it('project.checks: inWorkdir tuỳ chọn (engine chưa trả vẫn hợp lệ)', () => {
    const out = { configSha: SHA, problem: 'missing', checks: [], sharedCache: {}, cacheDirs: [] };
    expect(ProjectChecksOutputSchema.safeParse(out).success).toBe(true);
    expect(ProjectChecksOutputSchema.safeParse({ ...out, inWorkdir: true }).success).toBe(true);
  });

  it('AC-08-15 (hình dạng): event checks_draft_tested không nhận lệnh hay output, trường hợp lớn nhất ≤ 8 KB', () => {
    expect(DOMAIN_EVENT_TYPES).toContain('checks_draft_tested');
    const schema = domainEventPayloadSchema('checks_draft_tested');
    const results = Array.from({ length: CHECK_LIMITS.maxChecks }, (_, i) => ({ name: String(i).padStart(40, 'a'), status: 'cancelled' }));
    const payload = { projectId, configSha: 'a'.repeat(64), draftHash: HASH, results };
    expect(schema?.safeParse(payload).success).toBe(true);
    expect(utf8Bytes(JSON.stringify(payload))).toBeLessThanOrEqual(8 * 1024);
    expect(schema?.safeParse({ ...payload, results: [{ name: 'unit', status: 'passed', command: 'pnpm test' }] }).success).toBe(false);
  });
});
