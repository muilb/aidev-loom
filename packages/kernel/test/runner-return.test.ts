// T-04-36 (F03 R4d, 02 §11 `live`): rời session lúc model đang viết rồi quay lại / tải lại màn / mở cửa sổ thứ hai. Client
// quay lại làm đúng như màn hình: (đã subscribe `session:<id>`) gọi `session.transcript`, nạp `live`, rồi ghép các bản vá
// push sau đó theo `seq` (`partialPatchOrder`). Chữ cuối cùng phải giống hệt chữ của client không rời đi.
import fs from 'node:fs';
import path from 'node:path';
import {
  PARTIAL_TEXT_LIMITS, SessionTopicEventSchema, applyPartialTextPatch, partialPatchOrder, redactSecrets, type AgentEvent,
  type AgentPartialText, type AgentRunInput, type SessionLive, type SessionTranscriptPage,
} from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partialTextStream, type PartialTextEvent } from '../src/runner/partial.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => {
  ch?.dispose();
  vi.useRealTimers();
});

const FLUSH = PARTIAL_TEXT_LIMITS.flushMs;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await wait(2);
  if (!cond()) throw new Error('until: hết giờ');
}
const d = (text: string): AgentPartialText => ({ type: 'delta', text });
/** Một cổng chờ: lượt giả dừng ở `gate.wait`, test mở bằng `gate.open()`. */
function gate() {
  let open = (): void => {};
  let reached = false;
  const p = new Promise<void>((r) => (open = r));
  return { open: () => open(), get reached() { return reached; }, wait: () => ((reached = true), p) };
}

/** Client quay lại: trang mới nhất của `session.transcript` (như `useTranscript` khi mount). */
async function reopen(sessionId: string, stepRunId?: string): Promise<SessionTranscriptPage> {
  return ch.call<SessionTranscriptPage>('session.transcript', { sessionId, limit: 100, ...(stepRunId ? { stepRunId } : {}) });
}

/** Mọi event chữ dở của session đã đẩy từ vị trí `from` của `ch.published`; đúng schema topic (có `seq`). */
function partialsSince(sessionId: string, from = 0): PartialTextEvent[] {
  return ch.published
    .slice(from)
    .filter((p) => p.topic === `session:${sessionId}`)
    .flatMap((p) => p.events.map((e) => SessionTopicEventSchema.parse(e)))
    .filter((e): e is PartialTextEvent => e.type === 'text_partial' || e.type === 'text_partial_end');
}

/** Chữ một client thấy của khối đang mở: nạp bản hiện tại (`seed`) rồi ghép bản vá theo `seq`, như renderer. */
function shownBy(seed: SessionLive['partial'], events: readonly PartialTextEvent[]): string | null {
  let block = seed ? { key: `${seed.turn}:${seed.block}`, seq: seed.seq, text: seed.text } : null;
  for (const e of events) {
    const key = `${e.turn}:${e.block}`;
    if (e.type === 'text_partial_end') {
      if (block?.key === key) block = null;
      continue;
    }
    const mine = block?.key === key ? block : { key, seq: 0, text: '' };
    const order = partialPatchOrder(mine.seq, e.seq);
    if (order === 'stale') continue;
    const text = order === 'apply' ? applyPartialTextPatch(mine.text, e) : null;
    block = text === null ? null : { key, seq: e.seq, text };
  }
  return block?.text ?? null;
}

/** Mọi chữ engine đã lưu: DB (mọi bảng, gồm `events` và chuỗi hash), file dưới AIDEV_HOME, event đã commit. */
function stored(): string {
  const tables = ch.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>();
  const rows = tables.map((t) => JSON.stringify(ch.db.prepare(`SELECT * FROM "${t.name}"`).all()));
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(ch.rt.home);
  return [...rows, ...files, JSON.stringify(ch.committed)].join('\n');
}

/** Lượt giả: các nhóm chữ dở (mỗi nhóm chờ một nhịp gom), dừng ở `hold` sau nhóm thứ `holdAfter`, rồi trả `done`. */
function writer(groups: string[][], holdAfter: number, hold: ReturnType<typeof gate>, final: string) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    for (const [i, g] of groups.entries()) {
      for (const t of g) input.onPartialText?.(d(t));
      await wait(FLUSH + 40);
      if (i === holdAfter) await hold.wait();
    }
    yield* reply(final);
  };
}

describe('T-04-36 — quay lại session đang viết (engine thật, provider giả)', () => {
  it('AC-03-22: quay lại giữa lúc đang viết → thấy ngay phần đã hiện, bản vá sau ghép tiếp; chữ cuối giống client không rời đi', async () => {
    ch = chatHarness();
    const hold = gate();
    ch.fake.push(writer([['Xin chào '], ['bạn nhé '], ['hôm nay '], ['trời đẹp ']], 1, hold, 'Xin chào bạn nhé hôm nay trời đẹp'));
    const s = await ch.create('chào');
    await until(() => hold.reached);
    const page = await reopen(s.id);
    const mark = ch.published.length;
    expect(page.live?.partial).toMatchObject({ turn: 1, block: 0, seq: 2, text: 'Xin chào bạn nhé' });
    expect(page.live?.queuedInput).toBeNull();
    // Câu trả lời query chưa có mục `text` của khối đang viết.
    expect(page.items.some((e) => e.item.type === 'text')).toBe(false);
    hold.open();
    await until(() => partialsSince(s.id, mark).filter((e) => e.type === 'text_partial').length === 2);
    const stayed = shownBy(null, partialsSince(s.id));
    expect(shownBy(page.live?.partial ?? null, partialsSince(s.id, mark))).toBe(stayed);
    expect(stayed).toBe('Xin chào bạn nhé hôm nay trời đẹp');
    await ch.settle();
    // Chữ dở chỉ ở bộ nhớ: sau khi đọc bản hiện tại cũng không có gì được ghi.
    expect(stored()).not.toContain('Xin chào bạn nhé hôm nay trời đẹp ');
    expect((await reopen(s.id)).live).toEqual({ partial: null, queuedInput: null });
  });

  it('AC-03-22: quay lại đúng lúc khối vừa xong → chỉ có bản đầy đủ trong trang, `live.partial` null', async () => {
    ch = chatHarness();
    const hold = gate();
    ch.fake.push(async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
      input.onPartialText?.(d('Bản nháp đang '));
      await wait(FLUSH + 40);
      yield { type: 'text', text: 'Bản nháp đang xong.' };
      await hold.wait();
      yield* reply('Câu sau.');
    });
    const s = await ch.create('chào');
    await until(() => hold.reached);
    const page = await reopen(s.id);
    expect(page.live?.partial).toBeNull();
    expect(page.items.filter((e) => e.item.type === 'text').map((e) => (e.item.type === 'text' ? e.item.text : ''))).toEqual(['Bản nháp đang xong.']);
    hold.open();
    await ch.settle();
  });

  it('AC-03-22: khoá bị cắt giữa hai mẩu ngay lúc quay lại → câu trả lời không có phần nào của khoá, chữ sau đó vẫn ghép đúng', async () => {
    ch = chatHarness();
    const key = ['sk', '-ant-api03-', 'Kx7Lm9Pq'.repeat(5)].join('');
    const full = `Khoá là ${key} nhé.`;
    const cut = full.indexOf('Kx7Lm9Pq') + 12;
    const hold = gate();
    ch.fake.push(writer([[full.slice(0, cut)], [full.slice(cut)]], 0, hold, full));
    const s = await ch.create('khoá');
    await until(() => hold.reached);
    const page = await reopen(s.id);
    const mark = ch.published.length;
    expect(JSON.stringify(page)).not.toContain('Kx7Lm9Pq');
    expect(page.live?.partial?.text).toBe('Khoá là');
    hold.open();
    await until(() => partialsSince(s.id, mark).some((e) => e.type === 'text_partial'));
    expect(shownBy(page.live?.partial ?? null, partialsSince(s.id, mark))).toBe(shownBy(null, partialsSince(s.id)));
    expect(redactSecrets(full).startsWith(shownBy(null, partialsSince(s.id)) ?? '')).toBe(true);
    await ch.settle();
  });

  it('AC-03-22: hai session cùng viết → mỗi session chỉ trả khối của chính nó', async () => {
    ch = chatHarness();
    const holds = [gate(), gate()];
    ch.fake.push(writer([['CHU-CUA-MOT ']], 0, holds[0] ?? gate(), 'một'));
    ch.fake.push(writer([['CHU-CUA-HAI ']], 0, holds[1] ?? gate(), 'hai'));
    const a = await ch.create('một');
    await until(() => holds[0]?.reached === true);
    const b = await ch.create('hai');
    await until(() => holds[1]?.reached === true);
    const [pa, pb] = [await reopen(a.id), await reopen(b.id)];
    expect(pa.live?.partial?.text).toBe('CHU-CUA-MOT');
    expect(pb.live?.partial?.text).toBe('CHU-CUA-HAI');
    for (const h of holds) h.open();
    await ch.settle();
  });

  it('AC-03-22: mở cùng session ở hai cửa sổ vào hai lúc khác nhau → hai cửa sổ cùng chữ với client không rời đi', async () => {
    ch = chatHarness();
    const holds = [gate(), gate()];
    ch.fake.push(async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
      for (const [i, t] of ['Một ', 'hai ', 'ba ', 'bốn ', 'năm '].entries()) {
        input.onPartialText?.(d(t));
        await wait(FLUSH + 40);
        if (i === 0) await holds[0]?.wait();
        if (i === 2) await holds[1]?.wait();
      }
      yield* reply('Một hai ba bốn năm');
    });
    const s = await ch.create('đếm');
    await until(() => holds[0]?.reached === true);
    const first = await reopen(s.id);
    const markA = ch.published.length;
    holds[0]?.open();
    await until(() => holds[1]?.reached === true);
    const second = await reopen(s.id);
    const markB = ch.published.length;
    expect(first.live?.partial?.text).toBe('Một');
    expect(second.live?.partial).toMatchObject({ seq: 3, text: 'Một hai ba' });
    // Cửa sổ thứ nhất nhận cả bản vá đã nằm trong bản của cửa sổ thứ hai: không ảnh hưởng.
    holds[1]?.open();
    await until(() => partialsSince(s.id).filter((e) => e.type === 'text_partial').length === 5);
    const stayed = shownBy(null, partialsSince(s.id));
    expect(stayed).toBe('Một hai ba bốn năm');
    expect(shownBy(first.live?.partial ?? null, partialsSince(s.id, markA))).toBe(stayed);
    expect(shownBy(second.live?.partial ?? null, partialsSince(s.id, markB))).toBe(stayed);
    // Bản vá cũ tới sau câu trả lời (push gộp theo nhịp): cửa sổ hai bỏ, không lặp chữ.
    expect(shownBy(second.live?.partial ?? null, partialsSince(s.id, markA))).toBe(stayed);
    await ch.settle();
  });

  it('AC-03-19: Dừng lượt khi khối đang viết → mở lại không còn phần bị ngắt, chỉ còn mục dừng', async () => {
    ch = chatHarness();
    let started = false;
    ch.fake.push(async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
      input.onPartialText?.(d('BI-NGAT-6T1 dở '));
      await wait(FLUSH + 40);
      started = true;
      await new Promise<void>((r) => (input.signal.aborted ? r() : input.signal.addEventListener('abort', () => r(), { once: true })));
      yield { type: 'error', code: 'aborted', message: 'aborted', retryable: false };
    });
    const s = await ch.create('viết');
    await until(() => started);
    expect((await reopen(s.id)).live?.partial?.text).toBe('BI-NGAT-6T1 dở');
    ch.engine.runner.abort(s.id, 'cancel_turn');
    await ch.settle();
    const page = await reopen(s.id);
    expect(page.live).toEqual({ partial: null, queuedInput: null });
    expect(JSON.stringify(page)).not.toContain('BI-NGAT-6T1');
    expect(page.items.at(-1)?.item.type).toBe('error');
  });

  it('02 §11: chỉ trang mới nhất có `live`; trang cũ (có `cursor`) không có, kể cả khi đang viết', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('Lượt một xong'));
    const s = await ch.create('mở chat');
    await ch.settle();
    const hold = gate();
    ch.fake.push(writer([['TRANG-MOI-5K2 ']], 0, hold, 'TRANG-MOI-5K2 xong'));
    await ch.submit(s.id, 'lượt hai');
    await until(() => hold.reached);
    const latest = await ch.call<SessionTranscriptPage>('session.transcript', { sessionId: s.id, limit: 1 });
    expect(latest.live?.partial?.text).toBe('TRANG-MOI-5K2');
    expect(latest.nextCursor).not.toBeNull();
    const older = await ch.call<SessionTranscriptPage>('session.transcript', { sessionId: s.id, limit: 1, cursor: latest.nextCursor });
    expect(older.items).toHaveLength(1);
    expect(older).not.toHaveProperty('live');
    hold.open();
    await ch.settle();
  });
});

describe('T-04-36 — tin chat đang xếp hàng (engine thật, provider giả)', () => {
  it('AC-03-23: tin xếp hàng rồi quay lại → `queuedInput` đúng một tin, đã che; lượt mở → mục `user` thay chỗ, không trả nữa', async () => {
    ch = chatHarness({ maxParallel: 1 });
    ch.fake.push(() => reply('Lượt một xong'));
    const chat = await ch.create('mở chat');
    await ch.settle();
    // Một session khác giữ slot duy nhất → tin của chat phải xếp hàng.
    const holding = gate();
    ch.fake.push(async function* (): AsyncIterable<AgentEvent> {
      await holding.wait();
      yield* reply('xong');
    });
    await ch.create('giữ slot');
    await until(() => holding.reached);
    const key = ['gh', 'p_', 'Kx7Lm9Pq'.repeat(5)].join('');
    await ch.submit(chat.id, `TIN-XEP-HANG-3R7 khoá ${key}`);
    expect(ch.row(chat.id).state).toBe('queued');
    const page = await reopen(chat.id);
    expect(page.live?.queuedInput?.text).toBe(redactSecrets(`TIN-XEP-HANG-3R7 khoá ${key}`));
    expect(JSON.stringify(page)).not.toContain('Kx7Lm9Pq');
    expect(page.items.filter((e) => e.item.type === 'user')).toHaveLength(1);
    // Cửa sổ thứ hai cũng thấy đúng tin đó.
    expect((await reopen(chat.id)).live?.queuedInput).toEqual(page.live?.queuedInput);
    // Lọc theo bước khác → không có.
    expect((await reopen(chat.id, '01ARZ3NDEKTSV4RRFFQ69G5FAV')).live?.queuedInput).toBeNull();

    const turn = gate();
    ch.fake.push(async function* (): AsyncIterable<AgentEvent> {
      await turn.wait();
      yield* reply('Lượt hai xong', { sdk: 'sdk-1' });
    });
    holding.open();
    await until(() => turn.reached);
    const opened = await reopen(chat.id);
    expect(ch.row(chat.id).state).toBe('running');
    expect(opened.live?.queuedInput).toBeNull();
    expect(opened.items.filter((e) => e.item.type === 'user').at(-1)?.item).toEqual({ type: 'user', text: page.live?.queuedInput?.text });
    turn.open();
    await ch.settle();
    expect((await reopen(chat.id)).live?.queuedInput).toBeNull();
  });

  it('AC-03-23: tin chờ lượt provider (session `running`, lượt chưa mở) → vẫn là `queuedInput`', async () => {
    ch = chatHarness({ maxConcurrent: 1 });
    ch.fake.push(() => reply('Lượt một xong'));
    const chat = await ch.create('mở chat');
    await ch.settle();
    const holding = gate();
    ch.fake.push(async function* (): AsyncIterable<AgentEvent> {
      await holding.wait();
      yield* reply('xong');
    });
    await ch.create('giữ lượt provider');
    await until(() => holding.reached);
    ch.fake.push(() => reply('Lượt hai xong', { sdk: 'sdk-1' }));
    await ch.submit(chat.id, 'CHO-LUOT-8D2');
    await until(() => ch.row(chat.id).state === 'running');
    expect((await reopen(chat.id)).live?.queuedInput?.text).toBe('CHO-LUOT-8D2');
    holding.open();
    await ch.settle();
    expect((await reopen(chat.id)).live?.queuedInput).toBeNull();
  });

  it('AC-03-23: session không còn `queued` / `running` mà DB vẫn còn `pendingInput` → `queuedInput` null', async () => {
    ch = chatHarness({ maxParallel: 1 });
    ch.fake.push(() => reply('Lượt một xong'));
    const chat = await ch.create('mở chat');
    await ch.settle();
    const holding = gate();
    ch.fake.push(async function* (): AsyncIterable<AgentEvent> {
      await holding.wait();
      yield* reply('xong');
    });
    await ch.create('giữ slot');
    await until(() => holding.reached);
    await ch.submit(chat.id, 'CON-TRONG-DB-2W9');
    expect((await reopen(chat.id)).live?.queuedInput?.text).toBe('CON-TRONG-DB-2W9');
    // Step run vẫn `running` và còn `pendingInput` (như lúc engine chết trước khi lượt mở, F03 R4d); chỉ đổi state session.
    for (const [state, reason] of [['failed', 'interrupted'], ['paused', null], ['cancelled', null], ['succeeded', null]]) {
      ch.db.prepare('UPDATE sessions SET state = ?, state_reason = ? WHERE id = ?').run(state, reason, chat.id);
      expect((await reopen(chat.id)).live?.queuedInput, String(state)).toBeNull();
    }
    holding.open();
    await ch.settle();
  });
});

describe('kernel/runner — bản hiện tại của khối đang viết (đơn vị, timer giả)', () => {
  const j = (...p: string[]): string => p.join('');
  const PEM = j('-----BEGIN ', 'EC PRIVATE KEY-----\n', 'MHcCAQEEI', 'W'.repeat(60), '\n-----END ', 'EC PRIVATE KEY-----');
  const SAMPLES = [`Khoá là ${j('sk', '-ant-api03-', 'Kx7Lm9Pq'.repeat(5))} nhé.`, `Khoá riêng:\n${PEM}\nhết.`];

  it('AC-03-22: khoá cắt ở mọi vị trí, quay lại sau mẩu đầu → bản hiện tại không có phần khoá; ghép tiếp ra đúng phần đầu bản che', () => {
    vi.useFakeTimers();
    for (const full of SAMPLES) {
      const final = redactSecrets(full);
      for (let cut = 1; cut < full.length; cut++) {
        const published: PartialTextEvent[] = [];
        const s = partialTextStream({ stepRunId: 'sr1', turn: 1, publish: (e) => published.push(...e) });
        s.onPartialText(d(full.slice(0, cut)));
        vi.advanceTimersByTime(FLUSH);
        // Mẩu sau đã tới nhưng chưa tới nhịp đẩy: bản hiện tại vẫn chỉ là phần đã đẩy.
        s.onPartialText(d(full.slice(cut)));
        const snap = s.snapshot();
        const mark = published.length;
        for (const core of ['Kx7Lm9Pq', 'WWWWWWWW']) expect(JSON.stringify(snap), `cắt ở ${cut}`).not.toContain(core);
        expect(snap?.text ?? '').toBe(shownBy(null, published) ?? '');
        vi.advanceTimersByTime(FLUSH);
        const shown = shownBy(snap, published.slice(mark)) ?? '';
        expect(shown, `cắt ở ${cut}`).toBe(shownBy(null, published) ?? '');
        expect(final.startsWith(shown), `cắt ở ${cut}`).toBe(true);
      }
    }
  });

  it('`seq` 1, 2, 3… trong khối, về 1 ở khối mới; khối đóng / hết lượt → không còn bản hiện tại', () => {
    vi.useFakeTimers();
    const published: PartialTextEvent[] = [];
    const s = partialTextStream({ stepRunId: 'sr1', turn: 1, publish: (e) => published.push(...e) });
    expect(s.snapshot()).toBeNull();
    s.onPartialText(d('chưa-ổn-định'));
    expect(s.snapshot()).toBeNull();
    for (const t of [' một ', 'hai ']) {
      s.onPartialText(d(t));
      vi.advanceTimersByTime(FLUSH);
    }
    expect(s.snapshot()).toEqual({ stepRunId: 'sr1', turn: 1, block: 0, seq: 2, text: 'chưa-ổn-định một hai' });
    s.onPartialText({ type: 'discard' });
    expect(s.snapshot()).toBeNull();
    s.onPartialText(d('khối mới '));
    vi.advanceTimersByTime(FLUSH);
    expect(s.snapshot()).toMatchObject({ block: 1, seq: 1, text: 'khối mới' });
    s.finish();
    expect(s.snapshot()).toBeNull();
    expect(published.filter((e) => e.type === 'text_partial').map((e) => [e.block, e.seq])).toEqual([[0, 1], [0, 2], [1, 1]]);
  });
});
