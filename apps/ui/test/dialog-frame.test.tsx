// @vitest-environment jsdom
// T-12-59: khung hộp thoại chung và trường của nó.
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { AlertDialog, Dialog } from 'radix-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogField } from '../src/components/DialogField.tsx';
import { DialogFrame } from '../src/components/DialogFrame.tsx';

afterEach(cleanup);

function setup(over: { blocked?: boolean; error?: string } = {}) {
  const onSubmit = vi.fn();
  render(
    <Dialog.Root defaultOpen>
      <DialogFrame title="Tên hộp" description="Giải thích" cancel="Huỷ" submit="Tạo" blocked={over.blocked ?? false} error={over.error} onSubmit={onSubmit}>
        <DialogField label="Id" hint="Chữ thường" error="Sai dạng" describedBy={['chung']}>
          {(control) => <input {...control} />}
        </DialogField>
        <DialogField label="Mô tả">{(control) => <textarea {...control} />}</DialogField>
      </DialogFrame>
    </Dialog.Root>,
  );
  return { onSubmit, user: userEvent.setup() };
}

describe('DialogFrame', () => {
  it('có tên và mô tả cho trình đọc màn hình; Enter trong ô gửi form', async () => {
    const { onSubmit, user } = setup();
    const dialog = screen.getByRole('dialog', { name: 'Tên hộp' });
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Giải thích');
    await user.type(screen.getByLabelText('Id'), 'a{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('chưa gửi được: nút tắt, Enter không gửi', async () => {
    const { onSubmit, user } = setup({ blocked: true });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Tạo' }).disabled).toBe(true);
    await user.type(screen.getByLabelText('Id'), 'a{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('lỗi nằm cùng hàng nút, ngoài phần cuộn; Huỷ đóng hộp', async () => {
    const { user } = setup({ error: 'Không lưu được' });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Không lưu được');
    expect(alert.closest('.sh-dialog-body')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Huỷ' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('DialogField', () => {
  it('NFR-09: ô nối với lỗi, gợi ý và chú thích chung theo đúng thứ tự; ô không có gì thì không nối', () => {
    setup();
    const id = screen.getByLabelText('Id');
    expect(id.getAttribute('aria-invalid')).toBe('true');
    expect(id.getAttribute('aria-describedby')).toBe(`${id.id}-error ${id.id}-hint chung`);
    expect(document.getElementById(`${id.id}-error`)?.textContent).toBe('Sai dạng');
    const plain = screen.getByLabelText('Mô tả');
    expect([plain.getAttribute('aria-invalid'), plain.getAttribute('aria-describedby')]).toEqual(['false', null]);
  });
});

describe('DialogFrame kiểu hỏi lại (`confirm`)', () => {
  function ask(over: { stayOpen?: boolean } = {}) {
    const [onSubmit, onReturnFocus] = [vi.fn(), vi.fn()];
    render(
      <AlertDialog.Root defaultOpen>
        <DialogFrame confirm danger title="Xoá?" description="Không khôi phục được" cancel="Huỷ" submit="Xoá" onSubmit={onSubmit} onReturnFocus={onReturnFocus} {...over} />
      </AlertDialog.Root>,
    );
    return { onSubmit, onReturnFocus, user: userEvent.setup() };
  }

  it('Huỷ nhận focus sẵn nên Enter không làm gì; đóng thì trả focus theo nơi gọi', async () => {
    const { onSubmit, onReturnFocus, user } = ask();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Huỷ' }));
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect([onSubmit.mock.calls.length, onReturnFocus.mock.calls.length]).toEqual([0, 1]);
  });

  it('nút chính gọi việc một lần rồi đóng; `stayOpen` thì để nơi gọi đóng', async () => {
    const first = ask();
    await first.user.click(screen.getByRole('button', { name: 'Xoá' }));
    expect(first.onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    cleanup();
    const second = ask({ stayOpen: true });
    await second.user.click(screen.getByRole('button', { name: 'Xoá' }));
    expect(second.onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});
