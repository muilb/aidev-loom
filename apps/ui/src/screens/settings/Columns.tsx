// Khung hai cột của mọi nhóm Settings (F16 R31; T-16-49). Khung chính dưới 1 200 px thì cột phải xếp dưới cột trái, nên thứ
// tự thẻ và thứ tự Tab như nhau ở cả hai cách xếp. Thẻ nào ở cột nào: Owner chốt 2026-12-28 (issue #690).
import type { ReactNode } from 'react';

export function Columns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="sh-two-col">
      <div className="st-form">{left}</div>
      <div className="st-form">{right}</div>
    </div>
  );
}
