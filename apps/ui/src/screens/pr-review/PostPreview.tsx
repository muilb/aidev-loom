// Đúng từng ký tự sẽ gửi lên GitHub (F10 R21, AC-10-56, AC-10-62; T-10-65). Không dựng Markdown; ký tự ẩn hiện thành mã.
import type { PrReviewPost } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../components/HiddenText.tsx';

export function PostPreview({ post, account }: { post: PrReviewPost; account: string }) {
  const { t } = useTranslation('f10');
  return (
    <section aria-label={t('post.preview')} className="pp-list">
      <div>
        <strong>{t('post.preview')}</strong>
        <p>{t('post.as', { account })}</p>
      </div>
      <div className="sh-card">
        <strong>{t('post.general')}</strong>
        <Body text={post.body} />
        <p className="sh-hint">{t('post.marker')}</p>
      </div>
      {post.comments.map((c) => (
        <div key={c.id} className="sh-card">
          <strong>{t('post.atLine')} <code><HiddenText text={`${c.path}:${c.line}`} /></code></strong>
          <Body text={c.body} />
        </div>
      ))}
    </section>
  );
}
