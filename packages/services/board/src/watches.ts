// Các bảng app đang theo dõi, và bảng nào được nghe thay đổi: trạm chỉ cho mỗi máy một số luồng (F17 R24).
/** Bằng `STREAM_LIMITS.device` của trạm. */
export const LISTEN_MAX = 8;

export interface Watch {
  stationId: string;
  loading: Promise<void> | null;
  /** Đang nghe thay đổi, kể cả lúc đang tự nối lại; `null` = phải tải lại cả bảng. */
  stop: (() => void) | null;
  /** `live`: bản sao đang khớp với trạm. `refused`: trạm không cho thêm luồng nên có đổi gì cũng không biết. */
  stream: 'waiting' | 'live' | 'refused';
  /** Trạm không còn project này: không có gì để nghe nên không chiếm chỗ. */
  gone: boolean;
  /** Lần người dùng mở, số lớn là mới hơn; 0 = mới chỉ app tự đọc. */
  opened: number;
  /** Màn hình có hỏi bảng này từ lần tải cuối, tức là đang xem. */
  viewed: boolean;
  /** Số lần đã tải xong và dùng bản tải được. */
  loads: number;
  /** Lúc bắt đầu tải gần nhất. */
  askedAt: number;
  /** Trước lúc này thì lần hỏi của màn hình là do app vừa báo có bản mới, không phải người dùng mở bảng. */
  answeredUntil: number;
  /** Trạm trả bảng sai dạng hoặc quá lớn: số lần liền, lỗi cuối, và lúc sớm nhất được tải lại. `null` = lần tải cuối không như vậy. */
  bad: { times: number; error: unknown; retryAt: number } | null;
  /** Số thay đổi mà bảng phải có, theo câu trả lời của trạm cho lệnh gửi từ máy này; 0 = không chờ gì. */
  due: number;
  catching: Promise<void> | null;
  /** Bảng trên máy vừa đổi, hoặc luồng tin vừa đứt. */
  moved(): void;
}

export function unlisten(w: Watch): void {
  w.stop?.();
  w.stop = null;
  w.stream = 'waiting';
}

export function createWatches() {
  const all = new Map<string, Watch>();
  let opens = 0;
  /** Bảng mở gần nhất được nghe trước; bảng app tự đọc chỉ lấy chỗ còn trống. */
  const listenable = (w: Watch): boolean => !w.gone && [...all.values()].filter((x) => !x.gone).sort((a, b) => b.opened - a.opened).slice(0, LISTEN_MAX).includes(w);

  function close(projectId: string): void {
    const w = all.get(projectId);
    if (w) unlisten(w);
    all.delete(projectId);
  }

  return {
    all, listenable, close,
    of(projectId: string, stationId: string): Watch {
      const old = all.get(projectId);
      if (old?.stationId === stationId) return old;
      close(projectId);
      const w: Watch = { stationId, loading: null, stop: null, stream: 'waiting', gone: false, opened: 0, viewed: false, loads: 0, askedAt: 0, answeredUntil: 0, bad: null, due: 0, catching: null, moved: () => undefined };
      all.set(projectId, w);
      return w;
    },
    /** Người dùng vừa mở bảng này: ngừng nghe bảng lâu nhất chưa mở lại nếu đã hết chỗ. */
    open(w: Watch): void {
      w.opened = ++opens;
      for (const other of all.values()) if (other.stop && !listenable(other)) unlisten(other);
    },
  };
}
export type Watches = ReturnType<typeof createWatches>;
