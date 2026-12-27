// Mở lại session đang chạy (F03 R4d, 02 §11; T-04-36): bản hiện tại của khối đang viết (`session.transcript` → `live`) và
// bản vá `text_partial` có `seq` ghép tiếp đúng chỗ dù bản vá đẩy trước lúc đọc bản hiện tại tới sau câu trả lời của query.
import { describe, expect, it } from 'vitest';
import {
  PARTIAL_TEXT_LIMITS,
  type PartialTextSnapshot,
  SessionTopicEventSchema,
  SessionTranscriptOutputSchema,
  applyPartialTextPatch,
  partialPatchOrder,
  partialTextPatch,
  redactSecrets,
  redactStablePrefix,
} from '../src/index.ts';

const SR = '01JABCDEFGHJKMNPQRSTVWXYZ0';
// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const KEY = ['gh', 'p_', 'Q7w8E9r0'.repeat(5)].join('');
const CORE = 'Q7w8E9r0';

interface Patch {
  seq: number;
  from: number;
  text: string;
}

/** Engine giả: chữ thô tới theo mẩu, mỗi nhịp gom đẩy một bản vá có `seq` (như kernel), giữ `sent` để trả bản hiện tại. */
function engineRun(chunks: readonly string[]) {
  let raw = '';
  let sent = '';
  let seq = 0;
  const steps: { patch: Patch | null; snapshot: PartialTextSnapshot | null }[] = [];
  for (const c of chunks) {
    raw += c;
    const next = redactStablePrefix(raw);
    const p = partialTextPatch(sent, next);
    let patch: Patch | null = null;
    if (p) {
      seq += 1;
      sent = next;
      patch = { seq, ...p };
    }
    steps.push({ patch, snapshot: sent === '' ? null : { stepRunId: SR, turn: 1, block: 0, seq, text: sent } });
  }
  return { steps, sent };
}

/** Client theo 02 §11: bản hiện tại thay chữ đang có khi mới hơn; bản vá theo `partialPatchOrder`. */
function client() {
  let shown = '';
  let seq = 0;
  let broken = false;
  return {
    snapshot(s: PartialTextSnapshot | null) {
      if (s && s.seq > seq) [shown, seq, broken] = [s.text, s.seq, false];
    },
    patch(p: Patch) {
      const order = partialPatchOrder(seq, p.seq);
      if (order === 'stale') return;
      const next = order === 'apply' && !broken ? applyPartialTextPatch(shown, p) : null;
      if (next === null) [shown, broken] = ['', true];
      else [shown, seq] = [next, p.seq];
    },
    get shown() {
      return shown;
    },
  };
}

const CHUNKS = ['Khoá mới là ', KEY.slice(0, 7), `${KEY.slice(7)} nhé, `, 'đừng ', 'gửi ', 'ai cả. ', 'Xong ', 'rồi.'];

describe('mở lại session đang viết (F03 R4d, 02 §11)', () => {
  it('AC-03-22: subscribe ở mọi bản vá, đọc bản hiện tại ở mọi bản vá sau đó, câu trả lời tới trước hay sau bản vá đang chờ → chữ cuối đúng, không lặp, không lộ khoá', () => {
    const { steps, sent } = engineRun(CHUNKS);
    const final = redactSecrets(CHUNKS.join(''));
    const patches = steps.map((s) => s.patch);
    for (let sub = 0; sub < steps.length; sub++) {
      for (let read = sub; read < steps.length; read++) {
        for (const replyFirst of [true, false]) {
          const c = client();
          const snapshot = steps[read]?.snapshot ?? null;
          // Bản vá đẩy sau lúc subscribe; những bản trước lúc đọc (sub+1..read) còn trong đợt gộp của kết nối.
          const pending = patches.slice(sub + 1, read + 1).filter((p): p is Patch => p !== null);
          if (replyFirst) c.snapshot(snapshot);
          for (const p of pending) {
            c.patch(p);
            expect(final.startsWith(c.shown)).toBe(true);
          }
          if (!replyFirst) c.snapshot(snapshot);
          expect(c.shown, `sub ${sub}, read ${read}`).toBe(snapshot?.text ?? '');
          for (const p of patches.slice(read + 1)) {
            if (p) c.patch(p);
            expect(final.startsWith(c.shown)).toBe(true);
            expect(c.shown).not.toContain(CORE);
          }
          expect(c.shown, `sub ${sub}, read ${read}, replyFirst ${replyFirst}`).toBe(sent);
        }
      }
    }
  });

  it('AC-03-22: khoá bị cắt giữa hai mẩu ngay lúc mở lại → bản hiện tại không chứa phần nào của khoá', () => {
    const { steps } = engineRun(CHUNKS.slice(0, 2));
    expect(steps.at(-1)?.snapshot?.text).toBe('Khoá mới là');
    expect(JSON.stringify(steps)).not.toContain(KEY.slice(0, 7));
  });

  it('thứ tự bản vá: kế tiếp → ghép; đã có → bỏ; thiếu bản giữa → hỏng khối', () => {
    expect(partialPatchOrder(0, 1)).toBe('apply');
    expect(partialPatchOrder(3, 4)).toBe('apply');
    expect(partialPatchOrder(3, 3)).toBe('stale');
    expect(partialPatchOrder(3, 1)).toBe('stale');
    expect(partialPatchOrder(3, 5)).toBe('gap');
    expect(partialPatchOrder(0, 2)).toBe('gap');
  });
});

describe('schema: `text_partial.seq`, `session.transcript.live`', () => {
  const head = { stepRunId: SR, turn: 2, block: 1 };
  const page = { items: [], nextCursor: null };

  it('text_partial bắt buộc có seq ≥ 1', () => {
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...head, seq: 1, from: 0, text: 'a' }).success).toBe(true);
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...head, from: 0, text: 'a' }).success).toBe(false);
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...head, seq: 0, from: 0, text: 'a' }).success).toBe(false);
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial_end', ...head, seq: 1, reason: 'final' }).success).toBe(false);
  });

  it('trang có hoặc không có live; live có khối đang viết và tin chưa chạy, hoặc null', () => {
    expect(SessionTranscriptOutputSchema.safeParse(page).success).toBe(true);
    expect(SessionTranscriptOutputSchema.safeParse({ ...page, live: { partial: null, queuedInput: null } }).success).toBe(true);
    const live = { partial: { ...head, seq: 3, text: 'Đang viết' }, queuedInput: { stepRunId: SR, text: 'Còn logout?' } };
    expect(SessionTranscriptOutputSchema.parse({ ...page, live })).toEqual({ ...page, live });
  });

  it('live sai: chữ rỗng, chữ quá trần, seq 0, thiếu trường, khoá thừa → bị từ chối', () => {
    const bad = [
      { partial: { ...head, seq: 1, text: '' }, queuedInput: null },
      { partial: { ...head, seq: 1, text: 'x'.repeat(PARTIAL_TEXT_LIMITS.maxChars + 1) }, queuedInput: null },
      { partial: { ...head, seq: 0, text: 'x' }, queuedInput: null },
      { partial: null },
      { partial: null, queuedInput: { stepRunId: SR, text: '' } },
      { partial: { ...head, seq: 1, text: 'x', raw: 'x y' }, queuedInput: null },
      { partial: null, queuedInput: null, interrupted: [] },
    ];
    for (const live of bad) expect(SessionTranscriptOutputSchema.safeParse({ ...page, live }).success, JSON.stringify(live)).toBe(false);
  });
});
