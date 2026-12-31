// Nút có icon vẽ, dùng chung. Tên cho trình đọc màn hình luôn là `label`; `text` là chữ hiện cạnh icon, tự ẩn khi vùng chứa quá hẹp.
import type { ButtonHTMLAttributes } from 'react';
import { ButtonIcon } from '../shell/icons.tsx';
import './icon-button.css';

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'children' | 'title' | 'aria-label'> {
  icon: Parameters<typeof ButtonIcon>[0]['name'];
  label: string;
  text?: string;
}

export function IconButton({ icon, label, text, ...rest }: IconButtonProps) {
  return (
    <button type="button" {...rest} className={text === undefined ? 'icon-btn' : 'icon-btn icon-btn-main'} aria-label={label} title={label}>
      <ButtonIcon name={icon} />
      {text !== undefined && <span className="icon-btn-text">{text}</span>}
    </button>
  );
}
