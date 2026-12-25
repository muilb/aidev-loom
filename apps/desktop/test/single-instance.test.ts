// T-16-38: mở exe lần hai trên cùng thư mục dữ liệu (F16 R22, AC-16-17) — logic của main.
import { describe, expect, it, vi } from 'vitest';
import { claimSingleInstance } from '../src/main/single-instance.ts';

function fakeApp(lock: boolean) {
  const second: (() => void)[] = [];
  return { requestSingleInstanceLock: () => lock, on: (_e: 'second-instance', cb: () => void) => second.push(cb), quit: vi.fn(), second };
}

describe('claimSingleInstance (T-16-38)', () => {
  it('AC-16-17: app đầu giữ khoá, có lần mở sau → hiện cửa sổ; tới trước khi có cửa sổ thì bỏ qua', () => {
    const app = fakeApp(true);
    const show = vi.fn();
    const one = claimSingleInstance(app, vi.fn());
    expect(one.primary).toBe(true);
    app.second.forEach((cb) => cb());
    one.onSecond(show);
    expect(show).not.toHaveBeenCalled();
    app.second.forEach((cb) => cb());
    expect(show).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('AC-16-17: đã có app khác → thoát ngay, không nghe gì', () => {
    const app = fakeApp(false);
    expect(claimSingleInstance(app, vi.fn()).primary).toBe(false);
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(app.second).toEqual([]);
  });
});
