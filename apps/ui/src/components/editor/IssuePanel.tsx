// Số lỗi và danh sách lỗi dưới ô soạn (F05 R4, NFR-09; T-05-36): Tab từ ô soạn ra nút mở danh sách, chọn một lỗi thì con trỏ về đúng dòng.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorIssue } from './text.ts';

/** Chờ ngừng gõ lâu hơn lúc kiểm lỗi, để trình đọc màn hình không chen vào giữa câu đang gõ. */
export const ANNOUNCE_AFTER_MS = 1000;

/** Số lỗi thành chữ; '' = không có gì. */
function useCount(issues: readonly EditorIssue[]): string {
  const { t } = useTranslation('f05');
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;
  if (issues.length === 0) return '';
  return errors === 0 ? t('editor.count.warnings', { warnings }) : warnings === 0 ? t('editor.count.errors', { errors }) : t('editor.count.both', { errors, warnings });
}

/** Câu cho trình đọc màn hình: chỉ đổi khi số lỗi đổi và đã ngừng gõ. Chưa từng có lỗi thì không nói gì. */
function useAnnounced(count: string, text: string): string {
  const { t } = useTranslation('f05');
  const [said, setSaid] = useState('');
  const next = count === '' && said !== '' ? t('editor.count.none') : count;
  useEffect(() => {
    const id = setTimeout(() => setSaid(next), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(id);
  }, [next, text]);
  return said;
}

/** Nút đang focus biến mất vì lỗi đó đã hết: trả focus về nút mở danh sách, hết lỗi thì về ô soạn. */
function useKeepFocus(onEmpty: () => void) {
  const last = useRef<HTMLElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (last.current === null || last.current.isConnected) return;
    last.current = null;
    const now = document.activeElement;
    if (now !== null && now !== document.body) return;
    if (toggle.current) toggle.current.focus();
    else onEmpty();
  });
  return {
    toggle,
    onFocus: (e: { target: HTMLElement }) => void (last.current = e.target),
    // Chrome cũng báo blur khi gỡ phần tử; lúc đó vẫn phải nhớ nó.
    onBlur: (e: { target: HTMLElement }) => {
      if (e.target.isConnected) last.current = null;
    },
  };
}

export interface IssuePanelProps {
  issues: readonly EditorIssue[];
  /** Chữ trong ô soạn, để biết còn đang gõ. */
  text: string;
  onPick(index: number): void;
  /** Focus đang ở đây mà không còn lỗi nào. */
  onEmpty(): void;
}

export function IssuePanel({ issues, text, onPick, onEmpty }: IssuePanelProps) {
  const { t } = useTranslation('f05');
  const listId = useId();
  const [open, setOpen] = useState(false);
  const count = useCount(issues);
  const said = useAnnounced(count, text);
  const { toggle, ...focus } = useKeepFocus(onEmpty);
  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {said}
      </p>
      {issues.length > 0 && (
        <div className="code-issues" {...focus}>
          <div className="code-issues-bar">
            <button ref={toggle} type="button" className="sh-btn" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(!open)}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span> {count}
            </button>
            {open && <span className="sh-hint">{t('editor.jumpHint')}</span>}
          </div>
          {open && (
            <ul id={listId} aria-label={t('editor.issues')}>
              {issues.map((i, n) => (
                <li key={n}>
                  <button type="button" className="code-issue" data-severity={i.severity} onClick={() => onPick(n)}>
                    <span className="code-issue-where">{t(`editor.where.${i.severity}`, { line: i.line })}</span> <bdi>{i.message}</bdi>
                    {i.suggestion !== undefined && (
                      <span className="code-issue-suggest">
                        <bdi>{t('editor.suggest', { name: i.suggestion })}</bdi>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
