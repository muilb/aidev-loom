// @vitest-environment jsdom
// T-16-52: mảnh giao diện dùng chung — đầu trang `ScreenHead` và hàng lưu `SaveBar`.
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SaveBar } from '../src/components/SaveBar.tsx';
import { ScreenHead } from '../src/components/ScreenHead.tsx';
import { createI18n } from '../src/i18n/i18n.ts';

afterEach(cleanup);

function show(ui: ReactElement, lng: 'vi' | 'ja' = 'vi') {
  const i18n = createI18n(lng);
  const wrap = (x: ReactElement) => <I18nextProvider i18n={i18n}>{x}</I18nextProvider>;
  const view = render(wrap(ui));
  return { user: userEvent.setup(), again: (x: ReactElement) => view.rerender(wrap(x)), view };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const none = () => undefined;

describe('ScreenHead (T-16-52)', () => {
  it('tên là tiêu đề đúng cấp, `id` nằm trên tiêu đề; nhãn không lẫn vào tên; dòng phụ và nút có đủ', () => {
    show(<ScreenHead id="x" level={2} title="web-shop" badge={<span>Đã tin cậy</span>} sub="C:/repo" actions={<button>Mở</button>} />);
    const title = screen.getByRole('heading', { level: 2, name: 'web-shop' });
    expect(title.id).toBe('x');
    expect(screen.getByText('Đã tin cậy')).toBeTruthy();
    expect(screen.getByText('C:/repo')).toBeTruthy();
    expect(button('Mở')).toBeTruthy();
  });

  it('chỉ có tên: tiêu đề cấp 1, không để lại khung trống cho dòng phụ và nút', () => {
    const { view } = show(<ScreenHead title="Chung" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Chung' })).toBeTruthy();
    expect(view.container.querySelector('.sh-hint, .sh-screen-head-actions')).toBeNull();
  });
});

describe('SaveBar (T-16-52, F12 R25)', () => {
  it('chưa sửa: "Chưa có thay đổi", hai nút tắt; sửa rồi: số thay đổi, hai nút bật; nháp sai chỉ tắt "Lưu"', () => {
    const { again } = show(<SaveBar changes={0} onUndo={none} onSave={none} />);
    expect(screen.getByText('Chưa có thay đổi')).toBeTruthy();
    expect([button('Hoàn tác').disabled, button('Lưu').disabled]).toEqual([true, true]);
    again(<SaveBar changes={2} onUndo={none} onSave={none} />);
    expect(screen.getByText('2 thay đổi chưa lưu')).toBeTruthy();
    expect([button('Hoàn tác').disabled, button('Lưu').disabled]).toEqual([false, false]);
    again(<SaveBar changes={2} valid={false} onUndo={none} onSave={none} />);
    expect([button('Hoàn tác').disabled, button('Lưu').disabled]).toEqual([false, true]);
    again(<SaveBar changes={2} saving onUndo={none} onSave={none} />);
    expect([button('Hoàn tác').disabled, button('Lưu').disabled]).toEqual([true, true]);
  });

  it('kết quả lưu của nơi dùng đứng thay câu trạng thái; `false` / `null` thì vẫn hiện câu trạng thái', () => {
    const { again } = show(<SaveBar changes={1} onUndo={none}><p>Không lưu được</p></SaveBar>);
    const state = screen.getByRole('status');
    expect(state.textContent).toBe('Không lưu được');
    again(<SaveBar changes={1} onUndo={none}>{false}</SaveBar>);
    // Cùng một ô, chỉ đổi chữ: trình đọc màn hình mới đọc.
    expect(screen.getByRole('status')).toBe(state);
    expect(state.textContent).toBe('1 thay đổi chưa lưu');
  });

  it('NFR-09: bấm "Hoàn tác" hoặc "Lưu" rồi nút tắt thì focus ở lại hàng lưu', async () => {
    const undo = vi.fn();
    const save = vi.fn();
    const { user, view } = show(<SaveBar changes={1} onUndo={undo} onSave={save} />);
    const bar = view.container.querySelector('.sh-save-bar');
    await user.click(button('Hoàn tác'));
    expect(undo).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(bar);
    button('Lưu').focus();
    await user.keyboard('{Enter}');
    expect(save).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(bar);
  });

  it('không có `onSave`: "Lưu" gửi form đúng một lần, "Hoàn tác" không gửi', async () => {
    const submit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    const { user } = show(<form onSubmit={submit}><SaveBar changes={1} onUndo={none} /></form>);
    await user.click(button('Hoàn tác'));
    expect(submit).not.toHaveBeenCalled();
    await user.click(button('Lưu'));
    expect(submit).toHaveBeenCalledOnce();
  });

  it('giao diện JA', () => {
    const { again } = show(<SaveBar changes={0} onUndo={none} />, 'ja');
    expect(screen.getByText('変更はありません')).toBeTruthy();
    again(<SaveBar changes={3} onUndo={none} />);
    expect(screen.getByText('未保存の変更 3 件')).toBeTruthy();
    expect([button('元に戻す').disabled, button('保存').disabled]).toEqual([false, false]);
  });
});
