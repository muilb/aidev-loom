// Chữ của repo ở màn tin cậy workflow (F12 R2d): hiện như dữ liệu (React tự thoát HTML), ký tự ẩn / đảo chiều thành `⟨U+XXXX⟩`
// có màu và tên nhóm khi rê chuột. Khối dài giữ nguyên dấu cách, xuống dòng; thứ tự hiển thị đúng thứ tự trong file.
import { useTranslation } from 'react-i18next';
import { hiddenCount, hiddenSegments } from './hidden-chars.ts';

export function HiddenText({ text, block = false }: { text: string; block?: boolean }) {
  const { t } = useTranslation('f12');
  const parts = hiddenSegments(text).map((p, i) =>
    typeof p === 'string' ? (
      p
    ) : (
      <span key={i} className="wt-hidden" data-kind={p.kind} title={t(`workflowTrust.hidden.${p.kind}`)}>
        {p.mark}
      </span>
    ),
  );
  return block ? (
    <pre className="wt-text" dir="ltr">
      {parts}
    </pre>
  ) : (
    <bdi>{parts}</bdi>
  );
}

/** Toàn văn kèm số ký tự ẩn (nếu có) để dev không bỏ sót. */
export function Body({ text }: { text: string }) {
  const { t } = useTranslation('f12');
  const n = hiddenCount(text);
  return (
    <>
      {n > 0 && (
        <p className="wt-warn" role="note">
          {t('workflowTrust.hiddenCount', { count: n })}
        </p>
      )}
      <HiddenText text={text} block />
    </>
  );
}
