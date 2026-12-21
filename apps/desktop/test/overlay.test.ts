// T-16-21 (F16 R6, AC-16-04): overlay icon taskbar cùng số "Cần bạn".
import { describe, expect, it } from 'vitest';
import {
  OVERLAY_REFRESH_MS, OVERLAY_SHOW_RETRY_MS, OVERLAY_SIZE, type OverlayState, createOverlay, overlayBitmap, overlayText,
} from '../src/main/overlay.ts';
import { mainStrings } from '../src/main/strings.ts';
import type { Clock } from '../src/main/tray-status.ts';

function fakeClock() {
  let t = 0;
  let timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => {
      const x = { at: t + ms, fn };
      timers.push(x);
      return x;
    },
    clearTimeout: (h) => void (timers = timers.filter((x) => x !== h)),
  };
  const advance = (ms: number): void => {
    t += ms;
    const due = timers.filter((x) => x.at <= t);
    timers = timers.filter((x) => x.at > t);
    for (const x of due) x.fn();
  };
  return { clock, advance };
}

function setup(o: { language?: string; refresh?: (set: (l: string) => void) => Promise<unknown> } = {}) {
  const { clock, advance } = fakeClock();
  let language = o.language ?? 'vi';
  let hasWindow = true;
  const calls: (OverlayState | null)[] = [];
  const overlay = createOverlay({
    set: (s) => (hasWindow && calls.push(s), hasWindow),
    strings: () => mainStrings(language),
    refreshStrings: () => o.refresh?.((l) => (language = l)) ?? Promise.resolve(),
    clock,
  });
  return { overlay, calls, advance, setWindow: (v: boolean) => (hasWindow = v), texts: () => calls.map((c) => c?.text ?? null) };
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

/** Ô 2 × 2 màu trắng của ảnh → lưới chữ 16 × 16; ô không đồng màu (chữ lệch lưới) thì ném lỗi. */
function glyphCells(text: string): { x: number; y: number }[] {
  const b = overlayBitmap(text);
  const white = (x: number, y: number): boolean => b.readUInt32LE((y * OVERLAY_SIZE + x) * 4) === 0xffffffff;
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < OVERLAY_SIZE; y += 2) {
    for (let x = 0; x < OVERLAY_SIZE; x += 2) {
      const n = [white(x, y), white(x + 1, y), white(x, y + 1), white(x + 1, y + 1)].filter(Boolean).length;
      if (n !== 0 && n !== 4) throw new Error(`chữ lệch lưới ở ${x},${y}`);
      if (n === 4) out.push({ x: x / 2, y: y / 2 });
    }
  }
  return out;
}

describe('T-16-21 — overlay taskbar (F16 R6)', () => {
  it('AC-16-04: chữ = đúng số tới 99, từ 100 là "99+", số 0 không có overlay', () => {
    expect([0, 1, 9, 10, 99, 100, 5000].map(overlayText)).toEqual([null, '1', '9', '10', '99', '99+', '99+']);
  });

  it('AC-16-04: ảnh BGRA đỏ, góc trong suốt, chữ trắng nằm gọn trong vòng tròn', () => {
    const b = overlayBitmap('8');
    expect(b).toHaveLength(OVERLAY_SIZE * OVERLAY_SIZE * 4);
    expect([...b.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    const edge = (OVERLAY_SIZE / 2) * OVERLAY_SIZE * 4 + 4 * 4;
    expect([...b.subarray(edge, edge + 4)]).toEqual([0x1c, 0x2b, 0xc4, 255]);
    for (const text of ['1', '8', '10', '88', '99+']) {
      const cells = glyphCells(text);
      expect(cells.length, text).toBeGreaterThan(5);
      // Mọi góc của ô chữ cách tâm ≤ bán kính (8 ô): không bị cắt bởi mép tròn.
      for (const { x, y } of cells) {
        expect(Math.hypot(Math.max(8 - x, x + 1 - 8), Math.max(8 - y, y + 1 - 8)), `${text} ${x},${y}`).toBeLessThanOrEqual(8);
      }
    }
  });

  it('AC-16-04: mỗi số một ảnh khác nhau, chữ số nào cũng có hình', () => {
    const all = [...Array.from({ length: 99 }, (_, i) => String(i + 1)), '99+'].map((t) => overlayBitmap(t).toString('base64'));
    expect(new Set(all).size).toBe(100);
  });

  it('AC-16-04: số đổi → đặt ngay, đổi dồn gộp ≤ 1 s và giữ số cuối; về 0 → bỏ overlay', () => {
    expect(OVERLAY_REFRESH_MS).toBeLessThanOrEqual(1000);
    const { overlay, texts, advance } = setup();
    overlay.setCount(1);
    expect(texts()).toEqual(['1']);
    advance(100);
    overlay.setCount(2);
    overlay.setCount(3);
    expect(texts()).toEqual(['1']);
    advance(OVERLAY_REFRESH_MS - 100);
    expect(texts()).toEqual(['1', '3']);
    advance(5000);
    overlay.setCount(3);
    expect(texts()).toEqual(['1', '3']);
    overlay.setCount(0);
    expect(texts()).toEqual(['1', '3', null]);
    expect(overlay.state()).toBeNull();
  });

  it('AC-16-04: mô tả VI / JA mang số thật, kể cả khi ảnh là "99+"', () => {
    const vi = setup();
    vi.overlay.setCount(120);
    expect(vi.overlay.state()).toEqual({ count: 120, text: '99+', description: 'Cần bạn, 120 việc đang chờ' });
    const ja = setup({ language: 'ja' });
    ja.overlay.setCount(2);
    expect(ja.overlay.state()?.description).toBe('要対応、対応待ち 2 件');
  });

  it('T-16-21: cửa sổ hiện (lần đầu hoặc từ khay) → đặt lại ngay và một lần nữa khi nút taskbar đã có', () => {
    const { overlay, calls, texts, advance, setWindow } = setup();
    setWindow(false);
    overlay.setCount(4);
    expect(overlay.state()).toBeNull();
    setWindow(true);
    overlay.onShown();
    expect(texts()).toEqual(['4']);
    calls.length = 0;
    advance(OVERLAY_SHOW_RETRY_MS);
    expect(texts()).toEqual(['4']);
    overlay.reapply();
    expect(texts()).toEqual(['4', '4']);
  });

  it('T-16-21: ngôn ngữ đổi → số hiện ngay, mô tả sửa sau; settings lỗi → giữ mô tả cũ', async () => {
    const a = setup({ refresh: async (set) => set('ja') });
    a.overlay.setCount(1);
    expect(a.overlay.state()?.description).toBe('Cần bạn, 1 việc đang chờ');
    await flush();
    expect(a.overlay.state()?.description).toBe('要対応、対応待ち 1 件');
    expect(a.calls).toHaveLength(2);
    const b = setup({ refresh: () => Promise.reject(new Error('engine dừng')) });
    b.overlay.setCount(1);
    await flush();
    expect(b.calls).toHaveLength(1);
  });
});
