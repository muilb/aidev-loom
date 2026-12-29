import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMORY_CONFIG,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  MEMORY_CONFIG_SCHEMA,
  MemoryConfigFileSchema,
  MemoryEvalRowSchema,
  MemoryFrontmatterSchema,
  MemoryLintIssueSchema,
  MemoryProposalSchema,
  MemoryUnitSchema,
  MemoryUsageRecordSchema,
  ProjectMemorySettingsSchema,
  SessionUsageSchema,
  SourceRefSchema,
  apiKind,
  memoryBodyIssue,
  memoryCapTokens,
  memoryWikiLinks,
  MEMORY_CORE_WARN_BYTES,
  resolveMemoryConfig,
  utf8Bytes,
  type MemoryGateway,
} from '../src/index.ts';

const PID = '01HZY0Z5W3E2N4T8Q9R6V7X1AB';

const entry = {
  id: 'auth-token-refresh',
  title: 'Refresh token phải đi qua TokenService',
  summary: 'Không gọi /oauth/refresh trực tiếp; TokenService xử lý khoá và retry',
  type: 'pitfall',
  paths: ['src/auth/**', 'src/api/client.ts'],
  tags: ['auth', 'oauth'],
  related: ['auth-moc', 'api-error-format'],
  status: 'active',
  supersedes: [],
  sources: [{ session: 'aidev/mui/41-sua-loi-refresh', pr: 812, sha: '3f2a1c9' }],
  created: '2026-12-09',
  updated: '2026-12-09',
};

function fieldOf(r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }): string[] {
  return (r.error?.issues ?? []).map((i) => `${i.path.join('.')}:${i.message}`);
}

describe('frontmatter mục memory (F15 R15)', () => {
  it('mục mẫu của spec §4.3 hợp lệ', () => {
    expect(MemoryFrontmatterSchema.safeParse(entry).success).toBe(true);
  });

  it('AC-15-04 (một phần: schema R15): `summary` hai dòng → lỗi', () => {
    const r = MemoryFrontmatterSchema.safeParse({ ...entry, summary: 'dòng một\ndòng hai' });
    expect(r.success).toBe(false);
    expect(fieldOf(r)).toContain('summary:summary_one_line');
  });

  it('AC-15-04 (một phần: schema R15): thiếu `sources` với `type: pitfall` → lỗi; `moc` thì không cần', () => {
    const { sources: _s, ...noSources } = entry;
    const r = MemoryFrontmatterSchema.safeParse(noSources);
    expect(fieldOf(r)).toContain('sources:sources_required');
    expect(MemoryFrontmatterSchema.safeParse({ ...noSources, sources: [] }).success).toBe(false);
    expect(MemoryFrontmatterSchema.safeParse({ ...noSources, type: 'moc' }).success).toBe(true);
  });

  it('`id` theo `[a-z0-9][a-z0-9-]{2,60}`; giới hạn title, summary, paths, tags, related', () => {
    const bad = (patch: object) => MemoryFrontmatterSchema.safeParse({ ...entry, ...patch }).success;
    expect(bad({ id: 'ab' })).toBe(false);
    expect(bad({ id: 'Auth-x' })).toBe(false);
    expect(bad({ id: `a${'b'.repeat(60)}` })).toBe(true);
    expect(bad({ id: `a${'b'.repeat(61)}` })).toBe(false);
    expect(bad({ title: 'x'.repeat(81) })).toBe(false);
    expect(bad({ summary: 'x'.repeat(201) })).toBe(false);
    expect(bad({ paths: Array.from({ length: 21 }, (_, i) => `p${i}/**`) })).toBe(false);
    expect(bad({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).toBe(false);
    expect(bad({ related: Array.from({ length: 21 }, (_, i) => `r-${i}x`) })).toBe(false);
    expect(bad({ type: 'note' })).toBe(false);
  });

  it('trường lạ → lỗi (02 §3.9b); thiếu `status` / `paths` → mặc định', () => {
    expect(MemoryFrontmatterSchema.safeParse({ ...entry, owner: 'mui' }).success).toBe(false);
    const { status: _st, paths: _p, tags: _t, related: _r, supersedes: _su, ...min } = entry;
    expect(MemoryFrontmatterSchema.parse(min)).toMatchObject({ status: 'active', paths: [], tags: [], related: [], supersedes: [] });
  });

  it('`sources`: mỗi phần tử có ít nhất một trong session, pr, sha, doc, wiki', () => {
    expect(SourceRefSchema.safeParse({}).success).toBe(false);
    expect(SourceRefSchema.safeParse({ doc: 'docs/v2/F15.md' }).success).toBe(true);
    expect(SourceRefSchema.safeParse({ wiki: 'decision/auth' }).success).toBe(true);
    expect(SourceRefSchema.safeParse({ sha: 'XYZ' }).success).toBe(false);
    expect(SourceRefSchema.safeParse({ pr: 0 }).success).toBe(false);
  });

  it('thân ≤ 2 KB, MOC ≤ 8 KB, đếm byte UTF-8', () => {
    expect(utf8Bytes('đ')).toBe(2);
    expect(utf8Bytes('認')).toBe(3);
    expect(utf8Bytes('😀')).toBe(4);
    expect(memoryBodyIssue('pitfall', 'a'.repeat(2048))).toBeNull();
    expect(memoryBodyIssue('pitfall', 'a'.repeat(2049))).toBe('body_too_large');
    expect(memoryBodyIssue('pitfall', '認'.repeat(683))).toBe('body_too_large');
    expect(memoryBodyIssue('moc', 'a'.repeat(8192))).toBeNull();
    expect(memoryBodyIssue('moc', 'a'.repeat(8193))).toBe('body_too_large');
  });

  it('wiki link kiểu Obsidian (R20): `[[id]]`, bỏ `|bí danh` và `#mục`, không trùng', () => {
    const body = 'Xem [[auth-moc]] và [[api-error-format|lỗi API]], [[auth-moc#Token]]; không phải [link](x).';
    expect(memoryWikiLinks(body)).toEqual(['auth-moc', 'api-error-format']);
    expect(memoryWikiLinks('không có link')).toEqual([]);
  });
});

describe('`.aidev/memory.yaml` và ghi đè của project (F15 R14, F12 R3b)', () => {
  it('file mẫu của spec hợp lệ; phải có `schema: aidev/memory@1`', () => {
    const file = {
      schema: MEMORY_CONFIG_SCHEMA,
      level: 'standard',
      retrieval: { active: 'score@1', shadow: ['navigate@1'] },
      consolidate: 'session_end@1',
      types: ['convention', 'pitfall', 'howto', 'decision', 'domain'],
      sources: { episodes: true },
      holdout: 0,
    };
    expect(MemoryConfigFileSchema.safeParse(file).success).toBe(true);
    expect(MemoryConfigFileSchema.safeParse({ ...file, schema: 'aidev/memory@2' }).success).toBe(false);
    expect(MemoryConfigFileSchema.safeParse({ level: 'lean' }).success).toBe(false);
    expect(MemoryConfigFileSchema.safeParse({ schema: MEMORY_CONFIG_SCHEMA }).success).toBe(true);
  });

  it('trường lạ, mức lạ, id chiến lược sai dạng, `active` nằm trong `shadow`, holdout > 100 → lỗi', () => {
    const s = (patch: object) => MemoryConfigFileSchema.safeParse({ schema: MEMORY_CONFIG_SCHEMA, ...patch }).success;
    expect(s({ k: 5 })).toBe(false);
    expect(s({ level: 'max' })).toBe(false);
    expect(s({ retrieval: { active: 'score', shadow: [] } })).toBe(false);
    expect(s({ retrieval: { active: 'score@1', shadow: ['score@1'] } })).toBe(false);
    expect(s({ consolidate: 'off' })).toBe(true);
    expect(s({ holdout: 101 })).toBe(false);
    expect(s({ types: ['moc'] })).toBe(false);
    expect(s({ sources: { episodes: false, wiki: true } })).toBe(false);
  });

  it('gộp: mặc định ← file ← ghi đè project; vắng hết → mặc định, memory bật', () => {
    expect(resolveMemoryConfig(null)).toEqual({ ...DEFAULT_MEMORY_CONFIG, enabled: true });
    const file = MemoryConfigFileSchema.parse({ schema: MEMORY_CONFIG_SCHEMA, level: 'deep', holdout: 5, sources: { episodes: false } });
    const r = resolveMemoryConfig(file, { level: 'lean', enabled: false });
    expect(r).toMatchObject({ enabled: false, level: 'lean', holdout: 5, sources: { episodes: false } });
    expect(r.retrieval).toEqual(DEFAULT_MEMORY_CONFIG.retrieval);
  });

  it('ghi đè project: strict, chỉ các khoá của R3b', () => {
    expect(ProjectMemorySettingsSchema.safeParse({}).success).toBe(true);
    expect(ProjectMemorySettingsSchema.safeParse({ enabled: true, level: 'standard', holdout: 10 }).success).toBe(true);
    expect(ProjectMemorySettingsSchema.safeParse({ types: ['convention'] }).success).toBe(false);
  });
});

describe('trần khối memory (F15 R46)', () => {
  it('2 / 5 / 10 % context; chưa biết context → 200 000', () => {
    expect(memoryCapTokens('lean', undefined)).toBe(4000);
    expect(memoryCapTokens('standard', 200_000)).toBe(10_000);
    expect(memoryCapTokens('deep', 1_000_000)).toBe(100_000);
  });
  it('không vượt 50 % phần context còn trống', () => {
    expect(memoryCapTokens('standard', 200_000, 12_000)).toBe(6000);
    expect(memoryCapTokens('standard', 200_000, 500_000)).toBe(10_000);
    expect(memoryCapTokens('standard', 200_000, 0)).toBe(0);
  });
});

describe('unit, bản ghi dùng, chi phí (F15 R7, R31, R47)', () => {
  const unit = {
    id: 'auth-token-refresh',
    tier: 'semantic',
    scope: 'team',
    kind: 'pitfall',
    title: 'Refresh token',
    summary: 'Dùng TokenService',
    paths: ['src/auth/**'],
    tags: ['auth'],
    links: ['auth-moc'],
    status: 'active',
    provenance: { source: 'team', version: 'a'.repeat(40), path: '.aidev/memory/auth-token-refresh.md', sources: [{ pr: 812 }] },
  };

  it('`MemoryUnit` của R7; `kind` gồm `episode` và `wiki:<type>`; tầng `code_map` giữ chỗ', () => {
    expect(MemoryUnitSchema.safeParse(unit).success).toBe(true);
    expect(MemoryUnitSchema.safeParse({ ...unit, kind: 'episode', tier: 'episodic', scope: 'local' }).success).toBe(true);
    expect(MemoryUnitSchema.safeParse({ ...unit, kind: 'wiki:decision', scope: 'wiki' }).success).toBe(true);
    expect(MemoryUnitSchema.safeParse({ ...unit, tier: 'code_map' }).success).toBe(true);
    expect(MemoryUnitSchema.safeParse({ ...unit, kind: 'note' }).success).toBe(false);
    expect(MemoryUnitSchema.safeParse({ ...unit, needsVerify: { reason: 'file_deleted' } }).success).toBe(true);
  });

  it('`memory_usage`: chọn ở shadow, bị cắt (`reason: budget`), agent đọc (`kind: read` có byte)', () => {
    const base = {
      kind: 'injected',
      unitId: 'auth-moc',
      scope: 'team',
      tier: 'semantic',
      strategy: 'navigate@1',
      mode: 'shadow',
      level: 'map',
      score: 3,
      signals: [{ name: 'moc', value: 1 }],
      reason: 'engine',
      tokensEst: 40,
      bytesRead: null,
      decisionId: null,
    };
    expect(MemoryUsageRecordSchema.safeParse(base).success).toBe(true);
    expect(MemoryUsageRecordSchema.safeParse({ ...base, mode: 'active', reason: 'budget' }).success).toBe(true);
    const read = { ...base, kind: 'read', strategy: null, mode: null, level: null, score: null, signals: [], reason: null, bytesRead: 512 };
    expect(MemoryUsageRecordSchema.safeParse(read).success).toBe(true);
    expect(MemoryUsageRecordSchema.safeParse({ ...base, mode: 'live' }).success).toBe(false);
    // Giá trị của 02 §10.1: `kind: injected|read`, `reason` bốn giá trị, một cột `level`.
    expect(MemoryUsageRecordSchema.safeParse({ ...base, kind: 'select' }).success).toBe(false);
    expect(MemoryUsageRecordSchema.safeParse({ ...read, reason: 'read' }).success).toBe(false);
    expect(MemoryUsageRecordSchema.safeParse({ ...base, level: 'standard' }).success).toBe(false);
    expect(MemoryUsageRecordSchema.safeParse({ ...base, selectionLevel: 'map' }).success).toBe(false);
  });

  it('`usage.memory` tách riêng trong usage của session, không bắt buộc', () => {
    const u = { tokens: 10, turns: 1, minutes: 1, inputTokens: 8, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(SessionUsageSchema.safeParse(u).success).toBe(true);
    const memory = { injectTokensEst: 6200, readTokensEst: 300, consolidateTokens: 0, decisionCalls: 0, decisionTokens: 0 };
    expect(SessionUsageSchema.safeParse({ ...u, memory }).success).toBe(true);
    expect(SessionUsageSchema.safeParse({ ...u, memory: { ...memory, injectTokensEst: -1 } }).success).toBe(false);
  });
});

describe('eval, đề xuất, cổng (F15 R12, R13, R34, R50)', () => {
  it('dòng dataset R50: có `expected`, không trường lạ', () => {
    expect(MemoryEvalRowSchema.safeParse({ request: 'Sửa lỗi refresh token', files: ['src/auth/token.ts'], expected: ['auth-token-refresh'] }).success).toBe(true);
    expect(MemoryEvalRowSchema.safeParse({ request: 'x', files: [], expected: [], code: 'diff' }).success).toBe(false);
  });

  it('đề xuất R34: `summary` ≤ 200, hành động hợp lệ', () => {
    const p = { title: 'T', summary: 'S', body: '', type: 'convention', paths: [], tags: [], related: [] };
    expect(MemoryProposalSchema.safeParse(p).success).toBe(true);
    expect(MemoryProposalSchema.safeParse({ ...p, action: 'supersede', targetId: 'auth-moc' }).success).toBe(true);
    expect(MemoryProposalSchema.safeParse({ ...p, action: 'merge' }).success).toBe(false);
  });

  it('`MemoryGateway.select` trả khối hay `null` (R22, R32)', async () => {
    const gw: MemoryGateway = { select: async (r) => (r.config === 'off' ? { block: null, blockHash: null } : { block: 'x', blockHash: 'h' }) };
    const req = { stepRunId: 's', stepId: 'implement', role: 'coder', profile: 'workspace-write' as const, model: { id: 'm', family: 'f', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' as const } };
    expect(await gw.select({ ...req, config: 'off' })).toEqual({ block: null, blockHash: null });
    expect((await gw.select({ ...req, config: { level: 'lean' } })).block).toBe('x');
  });
});

describe('API memory Phase 2 (F15 §6)', () => {
  it('đúng loại query / command', () => {
    for (const q of ['memory.list', 'memory.get', 'memory.usage', 'memory.tryRetrieve', 'memory.metrics', 'memory.lint', 'memory.config'] as const) {
      expect(apiKind(q)).toBe('query');
    }
    expect(apiKind('memory.eval.run')).toBe('command');
  });

  it('memory.list (R55): limit ≤ 500, mặc định 100, bộ lọc strict, có mâu thuẫn / có thể bỏ / mồ côi / ngôn ngữ', () => {
    const s = ENGINE_QUERIES['memory.list'].input;
    expect(s.parse({ projectId: PID })).toEqual({ projectId: PID, limit: 100 });
    expect(s.safeParse({ projectId: PID, limit: 501 }).success).toBe(false);
    expect(s.safeParse({ projectId: PID, filter: { needsVerify: true, type: 'pitfall' } }).success).toBe(true);
    expect(s.safeParse({ projectId: PID, filter: { owner: 'x' } }).success).toBe(false);
    const all = { conflicting: true, unused: true, orphan: true, lang: 'ja' };
    expect(s.safeParse({ projectId: PID, filter: all }).success).toBe(true);
    expect(s.safeParse({ projectId: PID, filter: { lang: 'fr' } }).success).toBe(false);
  });

  it('memory.usage / metrics: khoảng mặc định 30 ngày', () => {
    expect(ENGINE_QUERIES['memory.usage'].input.parse({ projectId: PID })).toMatchObject({ range: '30d', limit: 100 });
    expect(ENGINE_QUERIES['memory.metrics'].input.parse({ projectId: PID })).toEqual({ projectId: PID, range: '30d' });
    expect(ENGINE_QUERIES['memory.metrics'].input.safeParse({ projectId: PID, range: '1y' }).success).toBe(false);
  });

  it('memory.tryRetrieve: cần yêu cầu, tối đa 5 chiến lược', () => {
    const s = ENGINE_QUERIES['memory.tryRetrieve'].input;
    expect(s.safeParse({ projectId: PID, request: 'Sửa lỗi refresh token', files: ['src/auth/token.ts'], level: 'standard' }).success).toBe(true);
    expect(s.safeParse({ projectId: PID, request: '', files: [] }).success).toBe(false);
    expect(s.safeParse({ projectId: PID, request: 'x', files: [], strategies: Array(6).fill('score@1') }).success).toBe(false);
  });

  it('memory.lint: lỗi và cảnh báo theo R21', () => {
    const i = { severity: 'error', code: 'broken_link', file: '.aidev/memory/a.md', unitId: 'aaa', field: null, message: '[[khong-ton-tai]]' };
    expect(MemoryLintIssueSchema.safeParse(i).success).toBe(true);
    expect(MemoryLintIssueSchema.safeParse({ ...i, severity: 'warning', code: 'orphan' }).success).toBe(true);
    expect(MemoryLintIssueSchema.safeParse({ ...i, code: 'typo' }).success).toBe(false);
  });

  it('memory.config (F12 R3b): cấu hình đã gộp, file, ghi đè, kích thước file lõi', () => {
    const s = ENGINE_QUERIES['memory.config'].output;
    const effective = { ...resolveMemoryConfig({ schema: 'aidev/memory@1', level: 'lean' }, { holdout: 5 }) };
    const out = {
      configSha: 'a'.repeat(40),
      effective,
      file: { present: true, values: { schema: 'aidev/memory@1', level: 'lean' }, issue: null },
      project: { holdout: 5 },
      coreFiles: [{ path: 'CLAUDE.md', bytes: 9000 }, { path: 'AGENTS.md', bytes: null }],
    };
    expect(s.safeParse(out).success).toBe(true);
    expect(effective).toMatchObject({ enabled: true, level: 'lean', holdout: 5 });
    expect(s.safeParse({ ...out, coreFiles: [{ path: 'README.md', bytes: 1 }] }).success).toBe(false);
    expect(s.safeParse({ ...out, coreFiles: [{ path: 'CLAUDE.md', bytes: 1, text: 'x' }] }).success).toBe(false);
    expect(s.safeParse({ ...out, project: { wiki: true } }).success).toBe(false);
    expect(MEMORY_CORE_WARN_BYTES).toBe(8192);
    expect(ENGINE_QUERIES['memory.config'].input.safeParse({ projectId: PID, extra: 1 }).success).toBe(false);
  });

  it('memory.eval.run: 1–5 chiến lược, mức tuỳ chọn', () => {
    const s = ENGINE_COMMANDS['memory.eval.run'].input;
    expect(s.safeParse({ projectId: PID, strategies: ['score@1', 'navigate@1'], levels: ['lean', 'deep'] }).success).toBe(true);
    expect(s.safeParse({ projectId: PID, strategies: [] }).success).toBe(false);
  });
});
