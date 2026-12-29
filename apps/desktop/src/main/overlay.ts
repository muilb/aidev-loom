// Overlay icon taskbar cùng số "Cần bạn" (F16 R6, AC-16-04; T-16-21): số → chữ → ảnh BGRA vẽ trong main bằng font
// điểm ảnh nhỏ (không thêm dependency, không file ảnh). Không import electron: `shell-controls.ts` nối `setOverlayIcon`.
import type { MainStrings } from './strings.ts';
import { type Clock, createCoalescer, realClock } from './tray-status.ts';

/** AC-16-04: số mới hiện trong ≤ 1 s; nhiều lần đổi liên tiếp gộp lại như badge của renderer. */
export const OVERLAY_REFRESH_MS = 1000;
/** Windows tạo nút taskbar sau khi cửa sổ hiện một chút; đặt overlay trước lúc đó bị bỏ qua nên đặt lại sau chừng này. */
export const OVERLAY_SHOW_RETRY_MS = 1000;
/** Overlay 16 px chỉ đủ hai chữ số; số thật vẫn ở phần mô tả (cùng mức với badge trên thanh icon). */
const OVERLAY_MAX = 99;

/** Chữ trên overlay; `null` = không có việc chờ, bỏ overlay. */
export function overlayText(count: number): string | null {
  if (count <= 0) return null;
  return count > OVERLAY_MAX ? `${OVERLAY_MAX}+` : String(count);
}

/** Vẽ 32 px: đúng cỡ ở màn 200 %, và chữ xếp theo ô 2 × 2 nên Windows thu về 16 px ở màn 100 % vẫn rõ. */
export const OVERLAY_SIZE = 32;
const CELL = 2;
const RED = [0xc4, 0x2b, 0x1c] as const;

/** Mỗi chữ số là các hàng, `1` = tô. Cỡ lớn 5 × 7 cho 1–2 chữ số, cỡ nhỏ 3 × 5 cho "99+". */
const LARGE: Record<string, string> = {
  '0': '01110 10001 10001 10001 10001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00110 01000 10000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '01110 10000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00001 01110',
};
const SMALL: Record<string, string> = { '9': '111 101 111 001 111', '+': '000 010 111 010 000' };

/** Ảnh BGRA (alpha nhân sẵn, dạng `nativeImage.createFromBitmap` nhận): nền đỏ tròn, chữ trắng ở giữa. */
export function overlayBitmap(text: string): Buffer {
  const buf = Buffer.alloc(OVERLAY_SIZE * OVERLAY_SIZE * 4);
  const r = OVERLAY_SIZE / 2;
  for (let y = 0; y < OVERLAY_SIZE; y++) {
    for (let x = 0; x < OVERLAY_SIZE; x++) {
      const a = Math.min(1, Math.max(0, r - Math.hypot(x + 0.5 - r, y + 0.5 - r) + 0.5));
      buf.set([RED[2] * a, RED[1] * a, RED[0] * a, 255 * a].map(Math.round), (y * OVERLAY_SIZE + x) * 4);
    }
  }
  const font = text.length > 2 ? SMALL : LARGE;
  const glyphs = [...text].map((c) => (font[c] ?? '').split(' '));
  const cells = OVERLAY_SIZE / CELL;
  const width = glyphs.reduce((n, g) => n + (g[0]?.length ?? 0) + 1, -1);
  const top = Math.floor((cells - (glyphs[0]?.length ?? 0)) / 2);
  let left = Math.floor((cells - width) / 2);
  for (const g of glyphs) {
    g.forEach((row, gy) => [...row].forEach((bit, gx) => {
      if (bit !== '1') return;
      for (let i = 0; i < CELL * CELL; i++) {
        const px = (left + gx) * CELL + (i % CELL);
        const py = (top + gy) * CELL + Math.floor(i / CELL);
        buf.fill(255, (py * OVERLAY_SIZE + px) * 4, (py * OVERLAY_SIZE + px) * 4 + 4);
      }
    }));
    left += (g[0]?.length ?? 0) + 1;
  }
  return buf;
}

export interface OverlayState {
  count: number;
  text: string;
  description: string;
}

export interface OverlayOptions {
  /** `setOverlayIcon` của cửa sổ chính; `null` = bỏ overlay. `false` = chưa có cửa sổ, không đặt được. */
  set(state: OverlayState | null): boolean;
  strings(): MainStrings;
  /** Đọc lại ngôn ngữ trong Settings (main không nhận push khi đổi ngôn ngữ). Lỗi → giữ chuỗi đang có. */
  refreshStrings(): Promise<unknown>;
  clock?: Clock;
}

export interface Overlay {
  setCount(count: number): void;
  /** Cửa sổ vừa hiện lại: nút taskbar là nút mới, Windows đã bỏ overlay cũ. */
  onShown(): void;
  /** Đặt lại nguyên trạng (cửa sổ nhận focus: Explorer có thể đã khởi động lại, ngôn ngữ có thể đã đổi). */
  reapply(): void;
  /** Overlay đang đặt, cho móc E2E; `null` = không có. */
  state(): OverlayState | null;
}

export function createOverlay(opts: OverlayOptions): Overlay {
  const clock = opts.clock ?? realClock;
  let count = 0;
  let applied: OverlayState | null = null;

  function apply(): void {
    const text = overlayText(count);
    const next = text === null ? null : { count, text, description: opts.strings().overlayNeedsYou(count) };
    applied = opts.set(next) ? next : null;
  }
  // Số hiện ngay bằng chuỗi đang có; ngôn ngữ khác thì chỉ mô tả được sửa sau.
  function sync(): void {
    apply();
    if (applied === null) return;
    void opts.refreshStrings().then(
      () => {
        if (applied !== null && applied.description !== opts.strings().overlayNeedsYou(applied.count)) apply();
      },
      () => undefined,
    );
  }

  const changes = createCoalescer(sync, OVERLAY_REFRESH_MS, clock);
  return {
    setCount(n) {
      if (n === count) return;
      count = n;
      changes.request();
    },
    onShown() {
      changes.now();
      clock.setTimeout(() => changes.now(), OVERLAY_SHOW_RETRY_MS);
    },
    reapply: () => changes.now(),
    state: () => applied,
  };
}
