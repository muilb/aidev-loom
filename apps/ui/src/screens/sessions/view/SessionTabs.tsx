// Thanh tab của màn session (F03 R4–R7): mẫu tab của WAI-ARIA — ← / → / Home / End chuyển tab và mở luôn;
// chỉ tab đang mở nằm trong thứ tự Tab. Tab không có dữ liệu (ví dụ Thay đổi khi không có workspace, R10) thì
// `SessionView` không đưa vào danh sách.
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { RenderGuard } from '../../../components/RenderGuard.tsx';

export interface SessionTab<K extends string> {
  key: K;
  label: string;
}

export interface SessionTabsProps<K extends string> {
  label: string;
  tabs: readonly SessionTab<K>[];
  active: K;
  onChange(key: K): void;
  children: ReactNode;
}

const MOVE: Record<string, (i: number, n: number) => number> = {
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  Home: () => 0,
  End: (_i, n) => n - 1,
};

export function SessionTabs<K extends string>({ label, tabs, active, onChange, children }: SessionTabsProps<K>) {
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const move = MOVE[e.key];
    if (!move) return;
    e.preventDefault();
    const next = tabs[move(Math.max(0, tabs.findIndex((t) => t.key === active)), tabs.length)];
    if (!next) return;
    onChange(next.key);
    list.current?.querySelector<HTMLElement>(`[data-tab="${next.key}"]`)?.focus();
  };
  return (
    <>
      <div ref={list} className="sv-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${base}-${t.key}`}
            data-tab={t.key}
            aria-selected={t.key === active}
            aria-controls={`${base}-panel`}
            tabIndex={t.key === active ? 0 : -1}
            onClick={() => onChange(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="sv-panel" role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${active}`}>
        <RenderGuard area="main" resetKey={active}>
          {children}
        </RenderGuard>
      </div>
    </>
  );
}
