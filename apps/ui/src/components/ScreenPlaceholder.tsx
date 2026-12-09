import { useTranslation } from 'react-i18next';

export interface ScreenPlaceholderProps {
  /** Khoá i18n của tiêu đề màn (`<ns>:<khoá>`). */
  titleKey: string;
  /** `building`: màn Phase 1 đang làm; `laterPhase`: màn có ở phase sau (F16 plan §1). */
  kind: 'building' | 'laterPhase';
}

/** Trang giữ chỗ cho màn chưa làm. Luồng làn 1 thay bằng màn thật trong thư mục màn của mình. */
export function ScreenPlaceholder({ titleKey, kind }: ScreenPlaceholderProps) {
  const { t } = useTranslation();
  return (
    <section className="screen-placeholder" aria-labelledby="screen-placeholder-title">
      <h1 id="screen-placeholder-title">{t(titleKey)}</h1>
      <p>{kind === 'building' ? t('common:placeholder.building') : t('common:placeholder.laterPhase')}</p>
    </section>
  );
}
