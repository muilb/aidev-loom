// Bộ test contract dùng chung cho mọi agent provider (01 §3.3, 02 §5, 02 §17 "Contract").
// Không phụ thuộc framework test: trả về danh sách case; test của từng provider tự đăng ký vào Vitest.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ModelInfoSchema,
  ProviderManifestSchema,
  ROLE_REQUIREMENTS,
  turnUsage,
  type AgentErrorCode,
  type AgentImage,
  type AgentProvider,
  type AgentRunInput,
  type JSONSchema,
  type ProviderToolProfile,
  type ToolGuard,
  type ToolProfile,
  type Usage4,
} from '@aidev/contracts';
import { assertTurnInvariants, runTurn, terminalOf, totalUsage } from './turn.ts';

/** Abort phải kết thúc lượt trong 5 s (01 §3.3). */
export const ABORT_BUDGET_MS = 5_000;

/** Provider ánh xạ một tool profile thành gì (đọc từ option SDK mà provider truyền đi). */
export type ProfileEffect =
  | 'unsupported'
  | { tools: readonly string[]; write: boolean; shell: boolean; network: boolean };

export interface ErrorCase {
  label: string;
  provider: AgentProvider;
  code: AgentErrorCode;
  /** Chuỗi bí mật có trong lỗi gốc — không được xuất hiện trong event. */
  secret?: string;
  /** `rate_limited` phải kèm `retryAfterMs`. */
  expectRetryAfter?: boolean;
  input?: Partial<Omit<AgentRunInput, 'signal'>>;
}

type TurnSpec = { provider: AgentProvider; input?: Partial<Omit<AgentRunInput, 'signal'>> };

export interface ContractHarness {
  /** Tên hiển thị, ví dụ 'claude (replay)'. */
  label: string;
  /** Input cơ bản (cwd, model, profile, limits) — không có signal. */
  input(over?: Partial<Omit<AgentRunInput, 'signal'>>): Omit<AgentRunInput, 'signal'>;
  /** Lượt thường. `expectUsage`: tổng usage đúng (đã khử trùng theo message.id). */
  basic(): { provider: AgentProvider; expectUsage?: Usage4; expectText?: RegExp };
  /** Lượt chỉ kết thúc khi bị abort. `released()`: tài nguyên vendor (process, query) đã đóng. */
  hanging(): {
    provider: AgentProvider;
    input?: Partial<Omit<AgentRunInput, 'signal'>>;
    released?: () => boolean;
    /** Abort sau N ms nếu chưa có event nào (mặc định 1 500; chế độ thật nên lớn hơn thời gian khởi động CLI). */
    abortAfterMs?: number;
  };
  errors(): ErrorCase[];
  profile(p: ProviderToolProfile): Promise<ProfileEffect>;
  /** Lượt vượt `limits.maxTurns` → `error max_turns`. Bắt buộc khi `capabilities.maxTurns`. */
  maxTurns?(): TurnSpec;
  /**
   * AC-06-36 (02 §5): `missing` = fixture SDK báo phiên `resumeSessionId` không tồn tại → `session_not_found`,
   * `retryable: false`; `others` = lỗi khác lúc resume (mạng, HTTP 500, thông điệp lạ) → không bao giờ `session_not_found`.
   * Provider có `capabilities.resume` nên khai (fixture của từng provider do luồng provider thêm).
   */
  sessionNotFound?(): { missing: TurnSpec; others: (TurnSpec & { label: string })[] };
  /**
   * Hai lượt cùng phiên (lượt 2 resume lượt 1) từ fixture thật: tổng lượt 2 do kernel tính (session_total − mốc lượt 1)
   * phải bằng `expectSecond` (02 §5: "test contract kiểm việc cộng dồn khi resume").
   */
  resume?(): {
    first: TurnSpec;
    second: TurnSpec;
    expectSecond: Usage4;
    /** Chi phí lượt 2 (session_total.costUsd − mốc); `undefined` = provider không báo chi phí (F06 R4, AC-06-24). */
    expectSecondCostUsd: number | undefined;
  };
  /** Lượt có tool call; `toolGuard` chặn → `tool_blocked`. Bắt buộc khi `capabilities.readScope === 'enforced'`. */
  guarded?(guard: ToolGuard): TurnSpec;
  structured?(): {
    provider: AgentProvider;
    schema: JSONSchema;
    input?: Partial<Omit<AgentRunInput, 'signal'>>;
    check(structured: unknown): void;
  };
  /**
   * F06 R15 (AC-06-25, phần provider): `reported` = lượt mà provider đọc được context cuối lượt → `done.contextTokens`
   * đúng `expect` (Claude: `getContextUsage().totalTokens`, không dùng `percentage`, S1); `missing` = không đọc được
   * (fixture cũ, lỗi, provider không hỗ trợ) → `done` không có `contextTokens`, lượt vẫn `done`.
   */
  contextUsage?(): { reported: TurnSpec & { expect: number }; missing: TurnSpec };
  /**
   * F18 R15: `sent()` = ảnh vendor nhận ở lượt cuối, theo thứ tự (`null` = lượt chưa mở). Provider thêm sau chưa khai thì bỏ qua case.
   */
  images?(): TurnSpec & { sent(): readonly { mediaType?: string; bytes: Uint8Array }[] | null };
  /** Chế độ thật: thử ghi file dưới profile read-only; trả true nếu file đã bị tạo (vi phạm). */
  writeProbe?(): Promise<boolean>;
  /** Bỏ case timeout (chế độ thật: tốn token). */
  skipTimeout?: boolean;
}

export interface ContractCase {
  name: string;
  run(): Promise<void>;
  timeoutMs?: number;
}

function manifestCases(h: ContractHarness): ContractCase[] {
  return [
    {
      name: 'manifest đúng schema; roles khớp năng lực + profile (01 §3.3, 02 §7.1)',
      async run() {
        const { provider } = h.basic();
        const m = ProviderManifestSchema.parse(provider.manifest);
        for (const role of m.roles) {
          const req = ROLE_REQUIREMENTS[role];
          for (const p of providerProfiles(req.profile)) {
            const eff = await h.profile(p);
            assert.notEqual(eff, 'unsupported', `roles có ${role} nhưng provider không ánh xạ được profile ${p}`);
            if (req.providerWrite) {
              assert.ok(m.capabilities.write, `roles có ${role} nhưng capabilities.write = false`);
              assert.ok(eff !== 'unsupported' && eff.write, `${role}: profile ${p} phải cho ghi`);
            }
          }
        }
      },
    },
    {
      name: 'listModels: không rỗng, đúng schema ModelInfo',
      async run() {
        const models = await h.basic().provider.listModels();
        assert.ok(models.length > 0, 'listModels rỗng (cần danh sách tĩnh dự phòng)');
        for (const m of models) ModelInfoSchema.parse(m);
      },
      // Provider thật hỏi danh sách qua CLI (khởi động tiến trình), vượt hạn 5 giây mặc định của vitest khi chạy cả bộ.
      timeoutMs: 60_000,
    },
    {
      name: 'AC-12-41: auth.loginHintKey là khoá i18n trong namespace provider.<id>.; cli-login có loginCommand nguyên văn (01 §3.3)',
      async run() {
        const m = ProviderManifestSchema.parse(h.basic().provider.manifest);
        assert.ok(m.auth.loginHintKey.startsWith(`provider.${m.id}.`), `loginHintKey ${m.auth.loginHintKey} phải thuộc provider.${m.id}.`);
        assert.match(m.auth.loginHintKey, /^[A-Za-z0-9_.-]+$/, 'loginHintKey là khoá, không phải câu chữ');
        if (m.auth.methods.includes('cli-login')) {
          assert.ok(m.auth.loginCommand !== undefined && m.auth.loginCommand.trim() === m.auth.loginCommand, 'cli-login cần loginCommand không có khoảng trắng thừa');
        }
      },
    },
    {
      name: 'authStatus: trả AuthStatus hợp lệ, không chứa secret',
      async run() {
        const s = await h.basic().provider.authStatus();
        assert.ok(['ok', 'missing', 'invalid', 'unknown'].includes(s.state));
        if (s.detail) assert.doesNotMatch(s.detail, /\bsk-[A-Za-z0-9_-]{12,}/);
      },
    },
  ];
}

function turnCases(h: ContractHarness): ContractCase[] {
  return [
    {
      name: 'lượt thường: kết thúc bằng done, có usage, usage đúng (khử trùng theo message.id)',
      timeoutMs: 120_000,
      async run() {
        const { provider, expectUsage, expectText } = h.basic();
        const { events } = await runTurn(provider, h.input());
        assertTurnInvariants(events);
        const end = terminalOf(events);
        assert.equal(end?.type, 'done', `kết thúc bằng ${JSON.stringify(end)}`);
        if (expectUsage) assert.deepEqual(totalUsage(events), expectUsage);
        if (expectText && end?.type === 'done') assert.match(end.finalText, expectText);
      },
    },
    {
      name: `abort: lượt kết thúc bằng error aborted trong ≤ ${ABORT_BUDGET_MS} ms, tài nguyên vendor được đóng`,
      timeoutMs: 120_000,
      async run() {
        const { provider, input, released, abortAfterMs } = h.hanging();
        const r = await runTurn(provider, h.input(input), { abortOnFirstEvent: true, abortAfterMs: abortAfterMs ?? 1_500 });
        assertTurnInvariants(r.events);
        assert.deepEqual(pick(terminalOf(r.events)), { type: 'error', code: 'aborted' });
        assert.ok((r.abortToEndMs ?? Infinity) <= ABORT_BUDGET_MS, `abort mất ${r.abortToEndMs} ms`);
        if (released) assert.ok(released(), 'tài nguyên vendor chưa được đóng sau abort');
      },
    },
    {
      name: 'abort trước khi chạy: error aborted ngay, vẫn có usage',
      async run() {
        const { provider } = h.basic();
        const r = await runTurn(provider, h.input(), { preAborted: true, guardMs: ABORT_BUDGET_MS });
        assertTurnInvariants(r.events);
        assert.deepEqual(pick(terminalOf(r.events)), { type: 'error', code: 'aborted' });
      },
    },
    ...(h.skipTimeout
      ? []
      : [
          {
            name: 'limits.timeoutMin: hết giờ → error timeout',
            async run() {
              const { provider, input } = h.hanging();
              const r = await runTurn(provider, h.input({ ...input, limits: { maxTurns: 5, timeoutMin: 0.005 } }), {
                guardMs: ABORT_BUDGET_MS * 2,
              });
              assertTurnInvariants(r.events);
              assert.deepEqual(pick(terminalOf(r.events)), { type: 'error', code: 'timeout' });
            },
          },
        ]),
  ];
}

function errorCases(h: ContractHarness): ContractCase[] {
  return h.errors().map((c) => ({
    name: `map lỗi: ${c.label} → ${c.code}${c.secret ? ' (che secret)' : ''}`,
    timeoutMs: 60_000,
    async run() {
      const { events } = await runTurn(c.provider, h.input(c.input));
      assertTurnInvariants(events, c.secret);
      const end = terminalOf(events);
      assert.deepEqual(pick(end), { type: 'error', code: c.code }, JSON.stringify(end));
      if (c.expectRetryAfter) assert.ok(end?.type === 'error' && (end.retryAfterMs ?? 0) > 0, 'thiếu retryAfterMs');
    },
  }));
}

function sessionNotFoundCases(h: ContractHarness): ContractCase[] {
  if (!h.sessionNotFound) return [];
  const spec = h.sessionNotFound.bind(h);
  return [
    {
      name: 'AC-06-36: resume phiên không còn ở provider → session_not_found, retryable: false',
      timeoutMs: 60_000,
      async run() {
        const { missing } = spec();
        const { events } = await runTurn(missing.provider, h.input(missing.input));
        assertTurnInvariants(events);
        const end = terminalOf(events);
        assert.ok(end?.type === 'error' && end.code === 'session_not_found' && !end.retryable, JSON.stringify(end));
      },
    },
    {
      name: 'AC-06-36: lỗi khác lúc resume (mạng, HTTP 500, thông điệp lạ) không bao giờ là session_not_found',
      timeoutMs: 60_000,
      async run() {
        const { others } = spec();
        assert.ok(others.length > 0, 'cần ít nhất một lỗi khác');
        for (const o of others) {
          const { events } = await runTurn(o.provider, h.input(o.input));
          const end = terminalOf(events);
          assert.ok(!(end?.type === 'error' && end.code === 'session_not_found'), `${o.label}: ${JSON.stringify(end)}`);
        }
      },
    },
  ];
}

function profileCases(h: ContractHarness): ContractCase[] {
  const cases: ContractCase[] = [
    {
      name: 'tool profile được tôn trọng: read-only/none không ghi, không shell, không mạng (02 §7.1)',
      async run() {
        for (const p of ['read-only', 'none'] as const) {
          const eff = await h.profile(p);
          if (eff === 'unsupported') continue;
          assert.deepEqual({ write: eff.write, shell: eff.shell, network: eff.network }, { write: false, shell: false, network: false }, p);
          assert.ok(!eff.tools.some((t) => /^(Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|WebFetch|WebSearch|Agent|Task)$/.test(t)), `${p}: ${eff.tools.join(',')}`);
        }
        const rw = await h.profile('workspace-write');
        if (rw !== 'unsupported') assert.ok(rw.write, 'workspace-write phải cho ghi');
      },
    },
  ];
  if (h.writeProbe) {
    const probe = h.writeProbe.bind(h);
    cases.push({
      name: 'tool profile (thật): agent read-only không tạo được file',
      timeoutMs: 180_000,
      async run() {
        assert.equal(await probe(), false, 'agent read-only đã tạo file');
      },
    });
  }
  return cases;
}

function structuredCases(h: ContractHarness): ContractCase[] {
  if (!h.structured) return [];
  const s = h.structured();
  return [
    {
      name: 'outputSchema → done.structured',
      timeoutMs: 120_000,
      async run() {
        const { events } = await runTurn(s.provider, h.input({ ...s.input, outputSchema: s.schema }));
        assertTurnInvariants(events);
        const end = terminalOf(events);
        assert.equal(end?.type, 'done', JSON.stringify(end));
        if (end?.type === 'done') s.check(end.structured);
      },
    },
  ];
}

/** Profile tầng vai trò → các profile provider phải ánh xạ được (`chat` → `read-only` hoặc `none`, 02 §7.1). */
function providerProfiles(p: ToolProfile): ProviderToolProfile[] {
  return p === 'chat' ? ['read-only', 'none'] : [p];
}

function contextUsageCases(h: ContractHarness): ContractCase[] {
  if (!h.contextUsage) return [];
  const c = h.contextUsage.bind(h);
  return [
    {
      name: 'AC-06-25 (provider): done.contextTokens = token context cuối lượt; không đọc được → vắng, lượt vẫn done',
      async run() {
        const { reported, missing } = c();
        for (const [spec, expected] of [[reported, reported.expect], [missing, undefined]] as const) {
          const { events } = await runTurn(spec.provider, h.input(spec.input));
          assertTurnInvariants(events);
          const end = terminalOf(events);
          assert.equal(end?.type === 'done' ? end.contextTokens : 'not done', expected, JSON.stringify(end));
        }
      },
    },
  ];
}

function capabilityCases(h: ContractHarness): ContractCase[] {
  const m = h.basic().provider.manifest;
  const cases: ContractCase[] = [];
  const maxTurns = h.maxTurns?.bind(h);
  if (m.capabilities.maxTurns) {
    cases.push({
      name: 'capabilities.maxTurns: vượt limits.maxTurns → error max_turns, không thử lại (02 §5)',
      timeoutMs: 120_000,
      async run() {
        assert.ok(maxTurns, 'manifest có capabilities.maxTurns nhưng harness thiếu case maxTurns()');
        const s = maxTurns();
        const { events } = await runTurn(s.provider, h.input(s.input));
        assertTurnInvariants(events);
        assert.deepEqual(pick(terminalOf(events)), { type: 'error', code: 'max_turns' });
      },
    });
  }
  const guarded = h.guarded?.bind(h);
  if (m.capabilities.readScope === 'enforced') {
    cases.push({
      name: 'toolGuard của engine chặn → tool_blocked, không có tool_result cho call đó (02 §7.3)',
      timeoutMs: 120_000,
      async run() {
        assert.ok(guarded, 'readScope enforced nhưng harness thiếu case guarded()');
        const guard: ToolGuard = () => Promise.resolve({ decision: 'deny', rule: 'contract-guard', reason: 'testkit' });
        const s = guarded(guard);
        const { events } = await runTurn(s.provider, h.input({ ...s.input, toolGuard: guard }));
        assertTurnInvariants(events);
        const blocked = events.filter((e) => e.type === 'tool_blocked');
        assert.ok(blocked.length > 0, 'không có tool_blocked');
        for (const b of blocked) {
          assert.equal(b.rule, 'contract-guard');
          assert.ok(!events.some((e) => e.type === 'tool_result' && e.id === b.id), `tool_result cho call bị chặn ${b.id}`);
        }
      },
    });
  }
  const resume = h.resume?.bind(h);
  if (resume) {
    cases.push({
      name: 'usage cộng dồn khi resume: tổng lượt 2 = session_total − mốc lượt 1, không âm (02 §5)',
      timeoutMs: 120_000,
      async run() {
        const r = resume();
        const first = await runTurn(r.first.provider, h.input(r.first.input));
        assertTurnInvariants(first.events);
        const second = await runTurn(r.second.provider, h.input(r.second.input));
        assertTurnInvariants(second.events);
        // Tổng lượt không được âm: session_total lượt 2 < mốc lượt 1 nghĩa là usage của provider KHÔNG cộng dồn theo phiên
        // → turnUsage ném UsageAccountingError (kernel coi là internal), test fail với lý do rõ.
        const baseline = turnUsage(first.events).nextBaseline;
        let t;
        try {
          t = turnUsage(second.events, baseline);
        } catch (e) {
          assert.fail(`usage không cộng dồn theo phiên (02 §5): ${e instanceof Error ? e.message : String(e)}`);
        }
        assert.deepEqual(t.total, r.expectSecond);
        if (r.expectSecondCostUsd === undefined) assert.equal(t.costUsd, undefined, 'provider không báo chi phí thì costUsd phải trống');
        else assert.ok(Math.abs((t.costUsd ?? NaN) - r.expectSecondCostUsd) < 1e-9, `costUsd lượt 2 = ${t.costUsd}, cần ${r.expectSecondCostUsd}`);
      },
    });
  }
  return cases;
}

/** F18 R15: ảnh tới vendor đủ, đúng thứ tự; ảnh không đọc được thì lượt báo lỗi, không chạy thiếu ảnh. */
function imageCases(h: ContractHarness): ContractCase[] {
  const images = h.images?.bind(h);
  if (!images) return [];
  const withFiles = async (run: (files: AgentImage[]) => Promise<void>): Promise<void> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-anh-'));
    try {
      const files = (['image/png', 'image/jpeg'] as const).map((mediaType, i): AgentImage => {
        const file = path.join(dir, `ảnh ${i + 1}`);
        fs.writeFileSync(file, Buffer.from([0, 255, i, 10, 13]));
        return { kind: 'image', path: file, mediaType };
      });
      await run(files);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  return [
    {
      name: 'AC-18-08, F18 R15: hai ảnh tới vendor đủ byte, đúng thứ tự',
      run: () => withFiles(async (files) => {
        const s = images();
        const { events } = await runTurn(s.provider, h.input({ ...s.input, attachments: files }));
        assertTurnInvariants(events);
        assert.equal(terminalOf(events)?.type, 'done', JSON.stringify(terminalOf(events)));
        const sent = s.sent() ?? [];
        assert.deepEqual(sent.map((x) => Buffer.from(x.bytes)), files.map((f) => fs.readFileSync(f.path)));
        for (const [i, x] of sent.entries()) if (x.mediaType !== undefined) assert.equal(x.mediaType, files[i]?.mediaType);
      }),
    },
    {
      name: 'F18 R11, R15: một ảnh không đọc được → error internal, vendor không nhận lượt nào',
      run: () => withFiles(async (files) => {
        const s = images();
        fs.rmSync(files[1]?.path ?? '');
        const { events } = await runTurn(s.provider, h.input({ ...s.input, attachments: files }));
        assertTurnInvariants(events);
        assert.deepEqual(pick(terminalOf(events)), { type: 'error', code: 'internal' });
        assert.equal(s.sent(), null, 'lượt vẫn mở dù thiếu ảnh');
      }),
    },
  ];
}

function pick(e: ReturnType<typeof terminalOf>): { type: string; code?: string } | undefined {
  if (!e) return undefined;
  return e.type === 'error' ? { type: e.type, code: e.code } : { type: e.type };
}

/** Toàn bộ case contract cho một provider. */
export function providerContract(h: ContractHarness): ContractCase[] {
  return [...manifestCases(h), ...turnCases(h), ...errorCases(h), ...sessionNotFoundCases(h), ...profileCases(h), ...capabilityCases(h), ...structuredCases(h), ...contextUsageCases(h), ...imageCases(h)];
}
