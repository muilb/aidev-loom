// Toàn văn các file prompt rồi YAML, để đọc trước khi nhận một bản chưa được xác nhận (F05 R12, R14, INV-21): hộp xác nhận khi Lưu và màn xem
// bản nháp do AI viết. Ký tự ẩn hiện thành dạng thấy được.
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';
import type { WorkflowText } from './yaml-text.ts';

export function WorkflowFullText({ text }: { text: WorkflowText }) {
  const { t } = useTranslation('f05');
  return (
    <>
      {text.prompts.map((p) => (
        <section key={p.path} aria-label={p.path}>
          <h4>
            <HiddenText text={p.path} />
          </h4>
          <Body text={p.text} />
        </section>
      ))}
      <section aria-label={t('mine.yaml')}>
        <h4>{t('mine.yaml')}</h4>
        <Body text={text.yaml} />
      </section>
    </>
  );
}
