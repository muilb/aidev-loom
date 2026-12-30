// Dòng chữ dở của câu trả lời (F03 R4c). Markdown dở dang vẽ bằng `SafeMarkdown` (không HTML thô, AC-03-08) sau khi đóng
// tạm khối code / bảng (`closeOpenMarkdown`).
// - Đang viết: `aria-busy="true"`, đứng ngoài vùng `log` (`TranscriptView`) nên trình đọc màn hình không đọc từng mẩu; câu
//   trả lời được đọc một lần khi mục transcript thay nó tới vùng `log`.
// - Bị ngắt: mờ, nhãn "Bị ngắt — phần này không được lưu".
// Không có chuyển động nào ngoài con trỏ nhấp nháy, và con trỏ chỉ nhấp nháy khi không bật `prefers-reduced-motion` (CSS).
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { closeOpenMarkdown } from './partial-markdown.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';

export const PartialRow = memo(function PartialRow({ text, interrupted = false, drafting = false }: { text: string; interrupted?: boolean; drafting?: boolean }) {
  const { t } = useTranslation('f03');
  const markdown = useMemo(() => closeOpenMarkdown(text), [text]);
  if (interrupted) {
    return (
      <div className="tr-partial tr-partial-cut">
        <SafeMarkdown text={markdown} />
        <p className="tr-partial-note">{t('transcript.partial.interrupted')}</p>
      </div>
    );
  }
  return (
    <div className="tr-partial tr-partial-open" aria-busy="true">
      <SafeMarkdown text={markdown} cards={drafting ? 'writing' : undefined} />
    </div>
  );
});
