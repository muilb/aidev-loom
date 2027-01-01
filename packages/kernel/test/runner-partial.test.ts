// T-04-34 (F03 R4c, 02 §5 "Chữ dở", §11): chữ dở của lượt agent — che phần ổn định, nhịp ≤ 10 lần/s mỗi session, đóng
// khối đúng lý do trước mục transcript kế tiếp, và KHÔNG ghi vào transcript, `events` (cả chuỗi hash), DB.
import fs from 'node:fs';
import path from 'node:path';
import {
  PARTIAL_TEXT_LIMITS, applyPartialTextPatch, redactSecrets, type AgentEvent, type AgentPartialText, type AgentRunInput,
} from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partialTextStream, type PartialTextEvent } from '../src/runner/partial.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';

const FLUSH = PARTIAL_TEXT_LIMITS.flushMs;
const TEXT: AgentEvent = { type: 'text', text: 'x' };
const err = (code: Extract<AgentEvent, { type: 'error' }>['code']): AgentEvent => ({ type: 'error', code, message: code, retryable: false });
/** Khối kết thúc bằng bản đầy đủ, hoặc bị Dừng giữa chừng. */
const ENDINGS: readonly AgentEvent[] = [TEXT, err('aborted')];

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');
/** Khoá đầu dài đúng như khoá thật: loại này không biết trước độ dài, ngắn hơn thì bộ che chờ thêm vài chữ sau nó mới hiện tiếp. */
const KEYS = [j('sk', '-ant-api03-', 'Kx7Lm9Pq'.repeat(11), 'Kx7Lm9P'), j('gh', 'p_', 'Kx7Lm9Pq'.repeat(5)), j('AK', 'IA', 'KXLMPQRS12345678')];
const PEM = j('-----BEGIN ', 'EC PRIVATE KEY-----\n', 'MHcCAQEEI', 'W'.repeat(60), '\n-----END ', 'EC PRIVATE KEY-----');
const SAMPLES = [
  ...KEYS.map((k) => `Khoá là ${k} nhé.`),
  `Header: Authorization: Bearer ${KEYS[0] ?? ''} xong`,
  `password = ${KEYS[1] ?? ''} rồi`,
  `Khoá riêng:\n${PEM}\nhết.`,
];
/** Phần riêng của mỗi khoá: không bao giờ được thấy trong push. */
const CORES = ['Kx7Lm9Pq', 'KXLMPQRS', 'WWWWWWWW'];

/** Một lượt giả: các lời gọi stream được ghi lại theo đúng thứ tự `publish`. */
function harness() {
  const published: PartialTextEvent[][] = [];
  const s = partialTextStream({ stepRunId: 'sr1', turn: 1, publish: (events) => published.push(events) });
  const delta = (text: string) => s.onPartialText({ type: 'delta', text });
  return { s, published, delta, flat: () => published.flat() };
}

/** Chữ UI đang hiện của từng khối sau mỗi bản vá (`applyPartialTextPatch`). */
function shownStates(events: readonly PartialTextEvent[]): string[] {
  const shown = new Map<number, string>();
  const out: string[] = [];
  for (const e of events) {
    if (e.type !== 'text_partial') continue;
    const next = applyPartialTextPatch(shown.get(e.block) ?? '', e);
    expect(next).not.toBeNull();
    shown.set(e.block, next ?? '');
    out.push(next ?? '');
  }
  return out;
}

/** Event không phải bản đầy đủ của khối, không kết thúc lượt: có thể tới khi khối còn đang viết. */
const PASSING: readonly AgentEvent[] = [
  { type: 'tool_call', id: 'c1', name: 'Read', input: {} },
  { type: 'tool_result', id: 'c1', ok: true, summary: 'ok' },
  { type: 'tool_blocked', id: 'c2', name: 'Bash', rule: 'permission', reason: 'denied' },
  { type: 'usage', scope: 'call', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  { type: 'compacted', trigger: 'auto', preTokens: 10 },
  { type: 'plugins_loaded', plugins: [], skills: ['a'] },
];

describe('kernel/runner — chữ dở: gom, che, đóng khối (đơn vị, timer giả)', () => {
  afterEach(() => vi.useRealTimers());

  it('AC-03-17: khoá bị cắt ở mọi vị trí giữa hai mẩu → mọi chữ đã hiện là phần đầu của bản che cuối; dừng giữa khoá không lộ khoá', () => {
    vi.useFakeTimers();
    for (const full of SAMPLES) {
      const final = redactSecrets(full);
      for (let cut = 1; cut < full.length; cut++) {
        for (const ending of ENDINGS) {
          const h = harness();
          h.delta(full.slice(0, cut));
          vi.advanceTimersByTime(FLUSH);
          if (ending === TEXT) h.delta(full.slice(cut));
          vi.advanceTimersByTime(FLUSH);
          h.published.push(h.s.closeFor(ending));
          const json = JSON.stringify(h.flat());
          for (const core of CORES) expect(json, `cắt ở ${cut}`).not.toContain(core);
          for (const shown of shownStates(h.flat())) expect(final.startsWith(shown), `cắt ở ${cut}: ${shown}`).toBe(true);
        }
      }
    }
  });

  it('AC-03-20: 8 session cùng viết → mỗi session ≤ 10 text_partial trong mọi cửa sổ 1 giây; ghép lại đúng phần đã ổn định', () => {
    vi.useFakeTimers();
    const sessions = Array.from({ length: 8 }, () => ({ h: harness(), times: [] as number[] }));
    for (const x of sessions) {
      const publish = x.h.published.push.bind(x.h.published);
      x.h.published.push = (...items) => (x.times.push(Date.now()), publish(...items));
    }
    const t0 = Date.now();
    for (let ms = 0; ms < 3000; ms += 3) {
      sessions.forEach((x, i) => x.h.delta(`từ${i}-${ms} `));
      vi.advanceTimersByTime(3);
    }
    vi.advanceTimersByTime(FLUSH);
    for (const x of sessions) {
      expect(x.times.length).toBeGreaterThanOrEqual(25);
      for (const t of x.times) expect(x.times.filter((u) => u >= t && u < t + 1000).length).toBeLessThanOrEqual(10);
      expect(x.times[0]).toBe(t0 + FLUSH);
      const shown = shownStates(x.h.flat()).at(-1) ?? '';
      expect(shown.endsWith('-2997')).toBe(true);
    }
  });

  it('đóng khối: final không đẩy thêm chữ; stopped / failed đẩy nốt phần ổn định rồi đóng; discard → khối mới', () => {
    vi.useFakeTimers();
    const reasons: [AgentEvent, string][] = [[TEXT, 'final'], [err('aborted'), 'stopped'], [err('timeout'), 'stopped'], [err('auth'), 'failed'], [err('internal'), 'failed']];
    for (const [e, reason] of reasons) {
      const h = harness();
      h.delta('một hai ');
      vi.advanceTimersByTime(FLUSH);
      h.delta('ba bốn ');
      const closed = h.s.closeFor(e);
      const tail = reason === 'final' ? [] : [{ type: 'text_partial', stepRunId: 'sr1', turn: 1, block: 0, seq: 2, from: 7, text: ' ba bốn' }];
      expect(closed, reason).toEqual([...tail, { type: 'text_partial_end', stepRunId: 'sr1', turn: 1, block: 0, reason }]);
      vi.advanceTimersByTime(FLUSH * 3);
      expect(h.published).toEqual([[{ type: 'text_partial', stepRunId: 'sr1', turn: 1, block: 0, seq: 1, from: 0, text: 'một hai' }]]);
    }
    const h = harness();
    h.delta('nháp cũ ');
    vi.advanceTimersByTime(FLUSH);
    h.s.onPartialText({ type: 'discard' });
    h.delta('bản mới ');
    vi.advanceTimersByTime(FLUSH);
    expect(h.flat().map((e) => [e.type, e.block, 'reason' in e ? e.reason : e.text])).toEqual([
      ['text_partial', 0, 'nháp cũ'], ['text_partial_end', 0, 'discarded'], ['text_partial', 1, 'bản mới'],
    ]);
  });

  it('T-04-37: event khác tới giữa lúc viết, ở mọi vị trí → vẫn một khối, chữ nối tiếp là phần đầu của bản cuối', () => {
    vi.useFakeTimers();
    for (const full of SAMPLES) {
      const final = redactSecrets(full);
      for (let cut = 1; cut < full.length; cut++) {
        const h = harness();
        h.delta(full.slice(0, cut));
        vi.advanceTimersByTime(FLUSH);
        for (const e of PASSING) expect(h.s.closeFor(e), e.type).toEqual([]);
        h.delta(`${full.slice(cut)} `);
        vi.advanceTimersByTime(FLUSH);
        expect(new Set(h.flat().map((e) => e.block)), `cắt ở ${cut}`).toEqual(new Set([0]));
        expect(shownStates(h.flat()).at(-1), `cắt ở ${cut}`).toBe(final);
        for (const shown of shownStates(h.flat())) expect(final.startsWith(shown), `cắt ở ${cut}: ${shown}`).toBe(true);
        expect(h.s.closeFor({ type: 'text', text: full })).toEqual([{ type: 'text_partial_end', stepRunId: 'sr1', turn: 1, block: 0, reason: 'final' }]);
      }
    }
  });

  it('khối chưa hiện gì (chưa có chữ ổn định) → đóng mà không báo; hết lượt còn mở → failed; sau đó bỏ mọi tín hiệu', () => {
    vi.useFakeTimers();
    const h = harness();
    h.delta('chưa-xong');
    expect(h.s.closeFor(TEXT)).toEqual([]);
    h.delta('khối hai ');
    h.s.finish();
    h.delta('muộn ');
    vi.advanceTimersByTime(FLUSH * 2);
    expect(h.flat().map((e) => [e.type, e.block, 'reason' in e ? e.reason : e.text])).toEqual([['text_partial', 1, 'khối hai'], ['text_partial_end', 1, 'failed']]);
  });

  it(`trần maxChars: khối dài hơn ${PARTIAL_TEXT_LIMITS.maxChars} chữ thì ngừng đẩy thêm, chờ bản đầy đủ`, () => {
    vi.useFakeTimers();
    const h = harness();
    const word = 'chữ '.repeat(1000);
    const rounds = Math.ceil(PARTIAL_TEXT_LIMITS.maxChars / word.length) + 3;
    for (let i = 0; i < rounds; i++) {
      h.delta(word);
      vi.advanceTimersByTime(FLUSH);
    }
    const last = shownStates(h.flat()).at(-1) ?? '';
    expect(last.length).toBeLessThanOrEqual(PARTIAL_TEXT_LIMITS.maxChars);
    expect(last.length).toBeGreaterThan(PARTIAL_TEXT_LIMITS.maxChars - word.length - 1);
    expect(h.published.length).toBeLessThanOrEqual(Math.ceil(PARTIAL_TEXT_LIMITS.maxChars / word.length));
  });
});

// ------------------------------------------------------------------------------------------------------------------

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await wait(2);
  if (!cond()) throw new Error('until: hết giờ');
}

/** Lượt giả: gửi chữ dở theo từng nhóm, mỗi nhóm chờ một nhịp gom để kernel kịp đẩy. */
function writing(groups: AgentPartialText[][], rest: (input: AgentRunInput) => AsyncIterable<AgentEvent> | AgentEvent[]) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    for (const g of groups) {
      for (const p of g) input.onPartialText?.(p);
      await wait(FLUSH + 40);
    }
    yield* rest(input);
  };
}
const d = (text: string): AgentPartialText => ({ type: 'delta', text });

/** Mọi chữ engine đã lưu: DB (mọi bảng, gồm `events` và chuỗi hash), file dưới AIDEV_HOME (transcript JSONL), event đã commit. */
function stored(): string {
  const tables = ch.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>();
  const rows = tables.map((t) => JSON.stringify(ch.db.prepare(`SELECT * FROM "${t.name}"`).all()));
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(fs.readFileSync(p, 'latin1'), fs.readFileSync(p, 'utf8'));
    }
  };
  walk(ch.rt.home);
  return [...rows, ...files, JSON.stringify(ch.committed)].join('\n');
}

const sessionPushes = (id: string) => ch.published.filter((p) => p.topic === `session:${id}`).map((p) => p.events as { type: string; reason?: string; text?: string }[]);

describe('kernel/runner — chữ dở qua lượt thật của engine (provider giả)', () => {
  it('AC-03-18: chữ hiện dần, đóng `final` cùng đợt và ngay trước mục text đầy đủ; chữ dở không có trong transcript, events, chuỗi hash, DB', async () => {
    ch = chatHarness();
    ch.fake.push(writing([[d('NHAP-BO-7Q1 ')], [{ type: 'discard' }, d('Xin '), d('chào ')], [d('bạn nhé')]], () => reply('Xin chào bạn nhé')));
    const s = await ch.create('chào');
    await ch.settle();
    expect(typeof ch.fake.inputs[0]?.onPartialText).toBe('function');
    const pushes = sessionPushes(s.id);
    const kinds = pushes.map((p) => p.map((e) => (e.type === 'transcript' ? 'transcript' : `${e.type}:${e.reason ?? e.text ?? ''}`)));
    expect(kinds.filter((k) => k.some((x) => x.startsWith('text_partial')))).toEqual([
      ['text_partial:NHAP-BO-7Q1'],
      ['text_partial_end:discarded'],
      ['text_partial:Xin chào'],
      ['text_partial: bạn'],
      ['text_partial_end:final', 'transcript'],
    ]);
    const db = stored();
    expect(db).toContain('Xin chào bạn nhé');
    expect(db).not.toContain('NHAP-BO-7Q1');
    expect(JSON.stringify(ch.committed)).not.toContain('text_partial');
  });

  it('AC-03-19: Dừng lượt khi khối đang viết → đẩy nốt phần ổn định, đóng `stopped` trước mục dừng; không lưu ở đâu', async () => {
    ch = chatHarness();
    let started = false;
    ch.fake.push(writing([[d('DANG-VIET-4K2 '), d('câu chưa ')]], async function* (input) {
      started = true;
      input.onPartialText?.(d('xong rồi '));
      await new Promise<void>((r) => (input.signal.aborted ? r() : input.signal.addEventListener('abort', () => r(), { once: true })));
      yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
    }));
    const s = await ch.create('viết dài');
    await until(() => started);
    ch.engine.runner.abort(s.id, 'cancel_turn');
    await ch.settle();
    const last = sessionPushes(s.id).find((p) => p.some((e) => e.type === 'text_partial_end'));
    expect(last?.map((e) => e.type)).toEqual(['text_partial', 'text_partial_end', 'transcript']);
    expect(last?.[1]?.reason).toBe('stopped');
    expect(stored()).not.toContain('DANG-VIET-4K2');
  });

  it('AC-03-19: provider báo usage trước lỗi dừng → khối vẫn đóng `stopped`, phần đã hiện được giữ', async () => {
    ch = chatHarness();
    ch.fake.push(writing([[d('đang viết ')]], () => [
      { type: 'usage', scope: 'call', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, err('aborted'),
    ]));
    const s = await ch.create('viết');
    await ch.settle();
    const kinds = sessionPushes(s.id).map((p) => p.map((e) => (e.type === 'text_partial_end' ? e.reason : e.type)));
    expect(kinds.filter((k) => !k.includes('session')).slice(-3)).toEqual([['text_partial'], ['transcript'], ['stopped', 'transcript']]);
  });

  it('AC-03-19: provider lỗi giữa chừng → `failed`; provider ném lỗi (không có mục transcript) → vẫn đóng `failed`', async () => {
    ch = chatHarness();
    ch.fake.push(writing([[d('LOI-GIUA-9P3 ')]], () => [err('auth')]));
    ch.fake.push(writing([[d('NEM-LOI-2M8 ')]], () => {
      throw new Error('provider chết');
    }));
    const ids = [(await ch.create('một')).id];
    await ch.settle();
    ids.push((await ch.create('hai')).id);
    await ch.settle();
    const ends = ids.map((id) => sessionPushes(id).flat().filter((e) => e.type === 'text_partial_end').map((e) => e.reason));
    expect(ends).toEqual([['failed'], ['failed']]);
    const db = stored();
    expect(db).not.toContain('LOI-GIUA-9P3');
    expect(db).not.toContain('NEM-LOI-2M8');
  });
});
