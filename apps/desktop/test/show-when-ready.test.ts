// F16 R30 (T-16-46): cửa sổ làm việc phóng to đúng lúc hiện. Hành vi với cửa sổ thật ở e2e/window-size.e2e.ts.
import { describe, expect, it } from 'vitest';
import { type ReadyWindow, showWhenReady } from '../src/main/show-when-ready.ts';

function fakeWindow() {
  const calls: string[] = [];
  let ready: (() => void) | undefined;
  const win: ReadyWindow = {
    once: (_event, cb) => (ready = cb),
    maximize: () => void calls.push('maximize'),
    show: () => void calls.push('show'),
  };
  return { win, calls, ready: () => ready?.() };
}

describe('showWhenReady', () => {
  it('AC-16-27: trang chưa vẽ xong thì chưa phóng to và chưa hiện; xong thì phóng to rồi mới hiện', () => {
    const f = fakeWindow();
    showWhenReady(f.win, true);
    expect(f.calls).toEqual([]);
    f.ready();
    expect(f.calls).toEqual(['maximize', 'show']);
  });

  it('AC-16-27: cửa sổ phụ của session chỉ hiện, không phóng to', () => {
    const f = fakeWindow();
    showWhenReady(f.win, false);
    f.ready();
    expect(f.calls).toEqual(['show']);
  });
});
