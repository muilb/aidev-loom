// Dữ liệu giả cho màn Sessions (engine giả, dev + test). Chỉ sinh dữ liệu đúng schema `@aidev/contracts`;
// handler phân trang theo đúng hợp đồng `session.transcript` (không cursor = trang mới nhất, `nextCursor` = cũ hơn).
import type { AgentChoice, ApiOutput, ApiParsedInput, Id, SessionLive, TranscriptEntry } from '@aidev/contracts';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID giả tất định từ một số (26 ký tự Crockford). */
export function fakeId(n: number, prefix = '01J'): Id {
  let s = '';
  let x = Math.floor(n);
  for (let i = 0; i < 26 - prefix.length; i++) {
    s = CROCKFORD[x % 32] + s;
    x = Math.floor(x / 32);
  }
  return `${prefix}${s}`;
}

const AGENT: AgentChoice = { provider: 'claude', model: 'sonnet' };
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

/** Một lượt hội thoại: tin người dùng → mở lượt → text → tool call + kết quả → text. 6 mục. */
export function fakeTurn(sessionId: Id, turn: number, startIndex = (turn - 1) * 6): TranscriptEntry[] {
  const stepRunId = fakeId(1, '01S');
  const mk = (k: number, item: TranscriptEntry['item']): TranscriptEntry => ({
    id: `${sessionId}:${String(startIndex + k).padStart(8, '0')}`,
    stepRunId,
    turn,
    ts: T0 + (startIndex + k) * 1000,
    item,
  });
  return [
    mk(0, { type: 'user', text: `Câu hỏi số ${turn}` }),
    mk(1, { type: 'turn', agent: AGENT }),
    mk(2, { type: 'text', text: `Trả lời **lượt ${turn}**, xem \`src/a${turn}.ts\`.` }),
    mk(3, { type: 'tool_call', id: `call-${turn}`, name: 'Read', input: { file_path: `src/a${turn}.ts` } }),
    mk(4, { type: 'tool_result', id: `call-${turn}`, ok: true, summary: `120 dòng` }),
    mk(5, { type: 'text', text: `Xong lượt ${turn}.` }),
  ];
}

export function fakeTranscript(sessionId: Id, turns: number): TranscriptEntry[] {
  return Array.from({ length: turns }, (_, i) => fakeTurn(sessionId, i + 1)).flat();
}

/**
 * Handler `session.transcript` trên một kho mục theo session. Cursor = chỉ số (mờ với client) của mục đầu trang
 * vừa trả; trang tiếp là các mục trước đó.
 */
/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`: file đó gọi hàm này cho `createDevEngine`). */
export interface TranscriptHandlerHost {
  handle(name: 'session.transcript', fn: (input: ApiParsedInput<'session.transcript'>) => ApiOutput<'session.transcript'>): void;
}

/** `live` của trang mới nhất (F03 R4d) theo session; vắng = engine không trả. */
export type FakeLive = (sessionId: Id) => SessionLive | undefined;

export function registerFakeTranscript(engine: TranscriptHandlerHost, store: Map<Id, TranscriptEntry[]>, liveOf?: FakeLive): void {
  engine.handle('session.transcript', ({ sessionId, stepRunId, cursor, limit }) => {
    const all = (store.get(sessionId) ?? []).filter((e) => stepRunId === undefined || e.stepRunId === stepRunId);
    const end = cursor === undefined ? all.length : Number(cursor.slice(2));
    const start = Math.max(0, end - limit);
    const page = { items: all.slice(start, end), nextCursor: start > 0 ? `c:${start}` : null };
    const live = cursor === undefined ? liveOf?.(sessionId) : undefined;
    return live ? { ...page, live } : page;
  });
}
