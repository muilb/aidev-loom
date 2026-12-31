// @vitest-environment jsdom
// T-12-52: kho bản nháp của cửa sổ (F12 R25).
import { act, cleanup, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDraftStore, DraftContext, editField, useDraft, useDraftsIn, type DraftStore } from '../src/shell/drafts.ts';
import { useReportDrafts } from '../src/shell/window-bridge.ts';

afterEach(cleanup);

const within = (store: DraftStore) => ({ wrapper: ({ children }: { children: ReactNode }) => createElement(DraftContext.Provider, { value: store }, children) });
const mount = (store: DraftStore, saved: string[], key = 'projects/p1/checks/a') => renderHook((p: { saved: string[] }) => useDraft(key, p.saved), { ...within(store), initialProps: { saved } });

describe('kho bản nháp (T-12-52)', () => {
  it('đếm theo từng đoạn của khoá: p1 không gồm p10; tiền tố rỗng là cả cửa sổ; clear chỉ bỏ phần dưới tiền tố', () => {
    const s = createDraftStore();
    const listener = vi.fn();
    s.subscribe(listener);
    for (const k of ['projects/p1/memory/a', 'projects/p1/checks/b', 'projects/p10/memory/a', 'settings/jev']) s.set(k, 1);
    expect(['projects/p1', 'projects/p10', 'projects/p1/memory', 'settings/jev', '', 'projects/p2'].map(s.count)).toEqual([2, 1, 1, 1, 4, 0]);
    s.clear('projects/p1');
    expect([s.count(''), s.count('projects/p10')]).toEqual([2, 1]);
    expect(listener).toHaveBeenCalledTimes(5);
    s.clear('projects/p1');
    expect(listener).toHaveBeenCalledTimes(5);
  });

  it('AC-12-43: bản nháp còn sau khi component bị gỡ rồi dựng lại; Hoàn tác về giá trị đã lưu', () => {
    const store = createDraftStore();
    const first = mount(store, ['a']);
    act(() => first.result.current.set((v) => [...v, 'b']));
    act(() => first.result.current.set((v) => [...v, 'c']));
    first.unmount();
    const again = mount(store, ['a']);
    expect(again.result.current).toMatchObject({ value: ['a', 'b', 'c'], dirty: true });
    act(() => again.result.current.reset());
    expect(again.result.current).toMatchObject({ value: ['a'], dirty: false });
    expect(store.count('')).toBe(0);
  });

  it('sửa về đúng giá trị đã lưu, hoặc giá trị đã lưu đổi thành đúng bản nháp → hết bản nháp', () => {
    const store = createDraftStore();
    const h = mount(store, ['a']);
    act(() => h.result.current.set(['b']));
    act(() => h.result.current.set(['a']));
    expect(store.count('')).toBe(0);
    act(() => h.result.current.set(['b']));
    h.rerender({ saved: ['x'] });
    expect(h.result.current).toMatchObject({ value: ['b'], dirty: true });
    h.rerender({ saved: ['b'] });
    expect(h.result.current.dirty).toBe(false);
    expect(store.count('')).toBe(0);
  });

  it('lưu xong bỏ đúng bản đã gửi, kể cả khi component đã bị gỡ; đã gõ thêm lúc chờ thì giữ', () => {
    const store = createDraftStore();
    const h = mount(store, ['a']);
    act(() => h.result.current.set(['b']));
    const sent = h.result.current;
    act(() => sent.set(['b', 'c']));
    act(() => sent.saved(sent.value));
    expect(h.result.current.value).toEqual(['b', 'c']);
    const newest = h.result.current;
    h.unmount();
    newest.saved(newest.value);
    expect(store.count('')).toBe(0);
  });

  it('sửa về đúng giá trị đã lưu sau khi component đã bị gỡ → vẫn hết bản nháp', () => {
    const store = createDraftStore();
    const h = mount(store, ['a']);
    act(() => h.result.current.set(['b']));
    const last = h.result.current;
    h.unmount();
    last.set(['a']);
    expect(store.count('')).toBe(0);
  });

  it('useDraftsIn dựng lại khi số bản nháp dưới tiền tố đổi', () => {
    const store = createDraftStore();
    const h = renderHook(() => useDraftsIn('settings/limits'), within(store));
    act(() => store.set('settings/limits/budget', {}));
    expect(h.result.current).toBe(1);
    act(() => store.clear(''));
    expect(h.result.current).toBe(0);
  });

  it('editField: giữ ô khác, gõ lại đúng giá trị đang lưu thì bỏ ô đó', () => {
    const d: Partial<Record<'a' | 'b', string>> = { a: '1' };
    expect(editField(d, 'b', '2', '9')).toEqual({ a: '1', b: '2' });
    expect(editField(d, 'a', '9', '9')).toEqual({});
  });
});

describe('báo số bản nháp cho main (T-16-48)', () => {
  it('gửi số lúc đầu và mỗi khi số đổi, không gửi lại số cũ; gỡ thì thôi; không có bridge thì không lỗi', () => {
    const store = createDraftStore();
    renderHook(() => useReportDrafts(store)).unmount();
    const reportDrafts = vi.fn();
    vi.stubGlobal('aidev', { window: { reportDrafts } });
    const h = renderHook(() => useReportDrafts(store));
    store.set('settings/jev', 1);
    store.set('settings/jev', 2);
    store.set('projects/p1/memory/a', 1);
    store.clear('settings/jev');
    store.set('projects/p10/overview/main', 1);
    store.clear('projects/p1');
    h.unmount();
    store.clear('');
    vi.unstubAllGlobals();
    expect(reportDrafts.mock.calls).toEqual([
      [0, {}], [1, {}], [2, { p1: 1 }], [1, { p1: 1 }], [2, { p1: 1, p10: 1 }], [1, { p10: 1 }],
    ]);
  });
});
