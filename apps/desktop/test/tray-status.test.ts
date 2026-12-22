// T-16-10 (F16 R17, AC-16-12): nội dung khay và nhịp cập nhật.
import { describe, expect, it, vi } from 'vitest';
import { mainStrings } from '../src/main/strings.ts';
import { type Clock, TRAY_REFRESH_MS, createCoalescer } from '../src/main/tray-status.ts';

function fakeClock() {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => (timers.push({ at: t + ms, fn, id: ++id }), id),
    clearTimeout: (h) => {
      const i = timers.findIndex((x) => x.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  const advance = (ms: number) => {
    t += ms;
    for (const x of timers.filter((y) => y.at <= t)) {
      timers.splice(timers.indexOf(x), 1);
      x.fn();
    }
  };
  return { clock, advance, pending: () => timers.length };
}

describe('T-16-10 — khay (F16 R17)', () => {
  it('AC-16-12: tooltip = dòng đầu menu "aidev — N đang chạy · M đang chờ", luôn đủ hai số (VI, JA)', () => {
    expect(mainStrings('vi').trayTooltip(1, 0)).toBe('aidev — 1 đang chạy · 0 đang chờ');
    expect(mainStrings('vi').trayTooltip(3, 2)).toBe('aidev — 3 đang chạy · 2 đang chờ');
    expect(mainStrings('ja').trayTooltip(1, 0)).toBe('aidev — 実行中 1 件 · 待機中 0 件');
  });

  it('AC-16-12 / T-16-21: mục Cần bạn của menu khay cùng tên màn theo glossary (VI Cần bạn, JA 要対応)', () => {
    expect(mainStrings('vi').trayNeedsYou(0)).toBe('Cần bạn (0)');
    expect(mainStrings('vi').trayNeedsYou(4)).toBe('Cần bạn (4)');
    expect(mainStrings('ja').trayNeedsYou(4)).toBe('要対応 (4)');
    expect(mainStrings('ja-JP').trayNeedsYou(12)).toBe('要対応 (12)');
  });

  it('AC-16-12: cập nhật gộp tối đa 1 lần/giây, lần đổi cuối không bị mất (≤ 1 s)', () => {
    expect(TRAY_REFRESH_MS).toBe(1000);
    const { clock, advance, pending } = fakeClock();
    const fn = vi.fn();
    const c = createCoalescer(fn, TRAY_REFRESH_MS, clock);
    c.request();
    expect(fn).toHaveBeenCalledTimes(1);
    advance(100);
    c.request();
    c.request();
    advance(300);
    c.request();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(pending()).toBe(1);
    advance(599);
    expect(fn).toHaveBeenCalledTimes(1);
    advance(1);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(pending()).toBe(0);
    advance(5000);
    c.request();
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('T-16-10: now() vẽ ngay (vừa tạo khay) và huỷ lần đã hẹn; dispose huỷ hẹn', () => {
    const { clock, advance, pending } = fakeClock();
    const fn = vi.fn();
    const c = createCoalescer(fn, TRAY_REFRESH_MS, clock);
    c.request();
    advance(10);
    c.request();
    expect(pending()).toBe(1);
    c.now();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(pending()).toBe(0);
    advance(10);
    c.request();
    c.dispose();
    advance(2000);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
