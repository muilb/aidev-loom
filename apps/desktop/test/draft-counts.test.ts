// T-16-48: main giữ số bản nháp chưa lưu của từng cửa sổ (F12 R25).
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { installDraftCounts } from '../src/main/draft-counts.ts';
import { IPC } from '../src/shared/ipc.ts';

const A = '01J0000000000000000000000A';
const B = '01J0000000000000000000000B';

function setup() {
  const ipc = new EventEmitter();
  const log = vi.fn();
  const counts = installDraftCounts(ipc as never, log);
  const page = (id: number) => Object.assign(new EventEmitter(), { id });
  const send = (sender: EventEmitter, n: unknown, by: unknown = {}, url = 'aidev://app/index.html') =>
    ipc.emit(IPC.drafts, { sender, senderFrame: { url } }, n, by);
  return { counts, log, page, send };
}

describe('T-16-48 — số bản nháp theo cửa sổ', () => {
  it('giữ số mới nhất của từng cửa sổ, cộng mọi cửa sổ', () => {
    const { counts, page, send } = setup();
    const [a, b] = [page(1), page(2)];
    send(a, 1);
    send(a, 3);
    send(b, 2);
    expect([counts.of(1), counts.of(2), counts.of(9), counts.total()]).toEqual([3, 2, 0, 5]);
    send(a, 0);
    expect(counts.total()).toBe(2);
  });

  it('sender lạ hoặc số sai dạng → bỏ qua, ghi log', () => {
    const { counts, log, page, send } = setup();
    send(page(1), 5, {}, 'https://evil.example/');
    for (const bad of [-1, 1.5, Number.NaN, '3', null]) send(page(1), bad);
    expect([counts.total(), log.mock.calls.length]).toEqual([0, 6]);
  });

  it('T-12-57: giữ số theo project của từng cửa sổ; tin mới thay cả tin cũ; trang mất thì hết', () => {
    const { counts, page, send } = setup();
    const w = page(1);
    send(w, 4, { [A]: 2, [B]: 1 });
    expect([counts.of(1), counts.ofProject(1, A), counts.ofProject(1, B), counts.ofProject(2, A)]).toEqual([4, 2, 1, 0]);
    send(w, 1, { [B]: 1 });
    expect([counts.ofProject(1, A), counts.ofProject(1, B)]).toEqual([0, 1]);
    w.emit('render-process-gone');
    expect(counts.ofProject(1, B)).toBe(0);
  });

  it('T-12-57: phần theo project sai dạng → bỏ cả tin, ghi log, giữ số cũ', () => {
    const { counts, log, page, send } = setup();
    const w = page(1);
    send(w, 2, { [A]: 1 });
    const bad = [null, 'x', [1], { '../x': 1 }, { [A]: -1 }, { [A]: '1' }, { [A]: 5, [B]: 5 }];
    for (const by of bad) send(w, 9, by);
    expect([counts.of(1), counts.ofProject(1, A), log.mock.calls.length]).toEqual([2, 1, bad.length]);
  });

  it('cửa sổ đóng, trang tải lại hoặc renderer chết → hết bản nháp; điều hướng trong trang thì còn', () => {
    const { counts, page, send } = setup();
    const w = page(1);
    send(w, 1);
    w.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    w.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    expect(counts.total()).toBe(1);
    for (const gone of [['did-start-navigation', { isMainFrame: true, isSameDocument: false }], ['render-process-gone'], ['destroyed']] as const) {
      send(w, 1);
      w.emit(gone[0], gone[1]);
      expect(counts.total()).toBe(0);
    }
  });
});
