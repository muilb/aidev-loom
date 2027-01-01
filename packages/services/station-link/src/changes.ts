// Nghe thay đổi trạm đẩy xuống và tự nối lại (F17 R24, R32; plan F17 §5.1). Trạm gửi Server-Sent Events: mỗi thay đổi một dòng
// `data: <StationChange>`, và một dòng chú thích `:` mỗi 20 giây để biết còn nối.
import { STATION_NOTES_LINE, STATION_PATHS, StationChangeSchema, type StationChange } from '@aidev/contracts';
import { type StationClient, StationFailure, type StationProblem } from './client.ts';

/** Quá hai nhịp của trạm mà không có gì → coi như mất nối. */
export const SILENCE_MS = 45_000;
/** Chờ trước mỗi lần nối lại; hết danh sách thì giữ số cuối. */
export const RETRY_MS = [1000, 3000, 10_000, 30_000] as const;
/** Nối được lâu chừng này mới tính lại thời gian chờ từ đầu: trạm nhận rồi đóng ngay thì vẫn chờ lâu dần. */
export const STABLE_MS = 30_000;
/** Một dòng dài hơn chừng này là trả lời sai dạng. */
const MAX_LINE = 4 * 1024 * 1024;

export interface ChangeListener {
  onOnline(): void;
  onChange(change: StationChange): void;
  /** Ghi nhớ của project vừa đổi (R50); không có nội dung, và có thể mất khi đứt mạng nên nối lại thì cũng phải đọc lại. */
  onNotes?(): void;
  /** Mất nối hoặc lệch phiên bản; vẫn tự thử lại. */
  onOffline(problem: StationProblem): void;
  /**
   * Nghe tiếp cũng vô ích nên đã dừng: chứng chỉ khác, khoá không còn dùng được, trả lời sai dạng, hoặc bản sao không còn khớp
   * (`epoch_changed`: trạm đổi đợt dữ liệu, `onChange` lỗi): tải lại cả bảng.
   */
  onEnd(problem: StationProblem): void;
}

const RELOAD: StationProblem = { kind: 'refused', error: { code: 'epoch_changed' } };
const FINAL_REFUSALS: readonly string[] = ['unauthorized', 'revoked', 'epoch_changed', 'not_found'];

function isFinal(p: StationProblem): boolean {
  return p.kind === 'cert_changed' || p.kind === 'bad_reply' || (p.kind === 'refused' && FINAL_REFUSALS.includes(p.error.code));
}

/** Các thay đổi trong luồng chữ; bỏ qua dòng chú thích. `null` = ghi nhớ vừa đổi. */
async function* parseChanges(chunks: AsyncIterable<string>): AsyncGenerator<StationChange | null> {
  let rest = '';
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > MAX_LINE) throw new StationFailure({ kind: 'bad_reply' });
    for (const line of lines) {
      if (line.trimEnd() === STATION_NOTES_LINE) yield null;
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

  /** `false` = không áp được, phải tải lại cả bảng. Số không liền nhau là thường: trạm gộp các lần đổi của một thẻ thành bản mới nhất. */
  function take(change: StationChange): boolean {
    if (change.seq <= after) return true;
    try {
      on.onChange(change);
    } catch {
      return false;
    }
    after = change.seq;
    return true;
  }

  async function listen(): Promise<void> {
    let openedAt = Infinity;
    let problem: StationProblem = { kind: 'unreachable' };
    try {
      const chunks = await client.stream(STATION_PATHS.changes(at.projectId, at.epoch, after), SILENCE_MS, stop.signal);
      if (stop.signal.aborted) return;
      openedAt = Date.now();
      on.onOnline();
      for await (const change of parseChanges(chunks)) {
        if (stop.signal.aborted) return;
        if (change === null) on.onNotes?.();
        else if (!take(change)) throw new StationFailure(RELOAD);
      }
    } catch (err) {
      if (err instanceof StationFailure) problem = err.problem;
    }
    if (stop.signal.aborted) return;
    if (isFinal(problem)) return on.onEnd(problem);
    if (Date.now() - openedAt >= STABLE_MS) failures = 0;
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
