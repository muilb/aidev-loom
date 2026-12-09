// Bộ test contract dùng chung cho mọi agent provider (01 §3.3, 02 §5, 02 §17 "Contract").
// Không phụ thuộc framework test: trả về danh sách case; test của từng provider tự đăng ký vào Vitest.
import assert from 'node:assert/strict';
import {
  ModelInfoSchema,
  ProviderManifestSchema,
  ROLE_REQUIREMENTS,
  type AgentErrorCode,
  type AgentProvider,
  type AgentRunInput,
  type JSONSchema,
  type ToolProfile,
  type UsageEvent,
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

export interface ContractHarness {
  /** Tên hiển thị, ví dụ 'claude (replay)'. */
  label: string;
  /** Input cơ bản (cwd, model, profile, limits) — không có signal. */
  input(over?: Partial<Omit<AgentRunInput, 'signal'>>): Omit<AgentRunInput, 'signal'>;
  /** Lượt thường. `expectUsage`: tổng usage đúng (đã khử trùng theo message.id). */
  basic(): { provider: AgentProvider; expectUsage?: Omit<UsageEvent, 'type'>; expectText?: RegExp };
  /** Lượt chỉ kết thúc khi bị abort. `released()`: tài nguyên vendor (process, query) đã đóng. */
  hanging(): {
    provider: AgentProvider;
    input?: Partial<Omit<AgentRunInput, 'signal'>>;
    released?: () => boolean;
    /** Abort sau N ms nếu chưa có event nào (mặc định 1 500; chế độ thật nên lớn hơn thời gian khởi động CLI). */
    abortAfterMs?: number;
  };
  errors(): ErrorCase[];
  profile(p: ToolProfile): Promise<ProfileEffect>;
  structured?(): {
    provider: AgentProvider;
    schema: JSONSchema;
    input?: Partial<Omit<AgentRunInput, 'signal'>>;
    check(structured: unknown): void;
  };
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
          const eff = await h.profile(req.profile);
          assert.notEqual(eff, 'unsupported', `roles có ${role} nhưng provider không ánh xạ được profile ${req.profile}`);
          if (req.providerWrite) {
            assert.ok(m.capabilities.write, `roles có ${role} nhưng capabilities.write = false`);
            assert.ok(eff !== 'unsupported' && eff.write, `${role}: profile ${req.profile} phải cho ghi`);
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

function profileCases(h: ContractHarness): ContractCase[] {
  const cases: ContractCase[] = [
    {
      name: 'tool profile được tôn trọng: read-only/chat không ghi, không shell, không mạng (02 §7.1)',
      async run() {
        for (const p of ['read-only', 'chat'] as const) {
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

function pick(e: ReturnType<typeof terminalOf>): { type: string; code?: string } | undefined {
  if (!e) return undefined;
  return e.type === 'error' ? { type: e.type, code: e.code } : { type: e.type };
}

/** Toàn bộ case contract cho một provider. */
export function providerContract(h: ContractHarness): ContractCase[] {
  return [...manifestCases(h), ...turnCases(h), ...errorCases(h), ...profileCases(h), ...structuredCases(h)];
}
