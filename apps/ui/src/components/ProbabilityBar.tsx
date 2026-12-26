// Thanh xác suất Jev dùng chung: thẻ quyết định (session, F03 R11 / F14 §5) và thẻ "Cần bạn" (F09 R11). Chỉ là hình:
// `aria-hidden`, số luôn hiện bằng chữ bên cạnh ở nơi dùng. Class do nơi dùng truyền vào để giữ CSS riêng của từng màn.

export interface ProbabilityBarProps {
  /** Xác suất 0..1; null → chỉ có khung, không có phần tô. */
  p: number | null;
  /** Vạch ngưỡng 0..1; null / bỏ trống → không vạch. */
  threshold?: number | null | undefined;
  className: string;
  /** Class của vạch ngưỡng; cần khi có `threshold`. */
  thresholdClassName?: string | undefined;
}

const percent = (v: number): string => `${v * 100}%`;

export function ProbabilityBar({ p, threshold, className, thresholdClassName }: ProbabilityBarProps) {
  return (
    <span className={className} aria-hidden="true">
      {p !== null && <span style={{ inlineSize: percent(p) }} />}
      {threshold !== undefined && threshold !== null && <i className={thresholdClassName} style={{ insetInlineStart: percent(threshold) }} />}
    </span>
  );
}
