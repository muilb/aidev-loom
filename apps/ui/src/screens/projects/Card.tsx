// Thẻ và hàng của các tab Projects (T-12-56): thẻ `.sh-card` có tiêu đề, hàng "nhãn | điều khiển" (F16 R31).
import { useId, type ReactNode } from 'react';

/** Vùng mang tên của tiêu đề. `actions` đứng cuối hàng tiêu đề. */
export function Card({ title, actions, children }: { title: string; actions?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <section className="sh-card" aria-labelledby={id}>
      <div className="pj-card-head">
        <h3 id={id}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Một hàng có ô nhập; `htmlFor` là `id` của ô đó. */
export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="pj-field">
      <label htmlFor={htmlFor}>{label}</label>
      <div>{children}</div>
    </div>
  );
}
