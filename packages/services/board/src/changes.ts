// Nghe thay đổi trạm đẩy xuống và tự nối lại (F17 R24, R32; plan F17 §5.1). Trạm gửi Server-Sent Events: mỗi thay đổi một dòng
// `data: <StationChange>`, và một dòng chú thích `:` mỗi 20 giây để biết còn nối.
import { STATION_PATHS, StationChangeSchema, type StationChange } from '@aidev/contracts';
import { type StationClient, StationFailure, type StationProblem } from './client.ts';

/** Quá hai nhịp của trạm mà không có gì → coi như mất nối. */
export const SILENCE_MS = 45_000;
/** Chờ trước mỗi lần nối lại; hết danh sách thì giữ số cuối. */
export const RETRY_MS = [1000, 3000, 10_000, 30_000] as const;
/** Một dòng dài hơn chừng này là trả lời sai dạng. */
const MAX_LINE = 4 * 1024 * 1024;

export interface ChangeListener {
  onOnline(): void;
  onChange(change: StationChange): void;
  /** Mất nối hoặc lệch phiên bản; vẫn tự thử lại. */
  onOffline(problem: StationProblem): void;
  /**
   * Thử lại cũng vô ích nên đã dừng: chứng chỉ khác, khoá không còn dùng được, trạm đổi đợt dữ liệu (`epoch_changed`: tải lại cả
   * bảng), hoặc trả lời sai dạng.
   */
  onEnd(problem: StationProblem): void;
}

const FINAL_REFUSALS: readonly string[] = ['unauthorized', 'revoked', 'epoch_changed', 'not_found'];

function isFinal(p: StationProblem): boolean {
  return p.kind === 'cert_changed' || p.kind === 'bad_reply' || (p.kind === 'refused' && FINAL_REFUSALS.includes(p.error.code));
}

/** Các thay đổi trong luồng chữ; bỏ qua dòng chú thích. */
async function* parseChanges(chunks: AsyncIterable<string>): AsyncGenerator<StationChange> {
  let rest = '';
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > MAX_LINE) throw new StationFailure({ kind: 'bad_reply' });
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(line.slice(5));
      } catch {
        raw = null;
      }
      const change = StationChangeSchema.safeParse(raw);
      if (!change.success) throw new StationFailure({ kind: 'bad_reply' });
      yield change.data;
    }
  }
}

/** Nghe từ sau số `after` của đợt `epoch`; trả hàm dừng. Nối lại thì tiếp từ thay đổi cuối đã nhận. */
export function listenChanges(client: StationClient, at: { projectId: string; epoch: string; after: number }, on: ChangeListener): () => void {
  const stop = new AbortController();
  let { after } = at;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function listen(): Promise<void> {
    let problem: StationProblem = { kind: 'unreachable' };
    try {
      const chunks = await client.stream(STATION_PATHS.changes(at.projectId, at.epoch, after), SILENCE_MS, stop.signal);
      if (stop.signal.aborted) return;
      failures = 0;
      on.onOnline();
      for await (const change of parseChanges(chunks)) {
        if (stop.signal.aborted) return;
        if (change.seq <= after) continue;
        on.onChange(change);
        after = change.seq;
      }
    } catch (err) {
      if (err instanceof StationFailure) problem = err.problem;
    }
    if (stop.signal.aborted) return;
    if (isFinal(problem)) return on.onEnd(problem);
    on.onOffline(problem);
    timer = setTimeout(() => void listen(), RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    timer.unref();
  }

  void listen();
  return () => {
    stop.abort();
    clearTimeout(timer);
  };
}
