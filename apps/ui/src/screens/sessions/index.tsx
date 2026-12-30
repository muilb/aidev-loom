// Màn Sessions (F01, F03, F04) — điểm vào của khung F16 (`screens/registry.ts` nạp lười file này).
// Tiêu đề màn là `<h1>` ẩn trực quan (dòng tiêu đề sidebar của khung là `aria-hidden` và ẩn khi cửa sổ hẹp), có ngay
// khi màn mở; thân màn (cây, transcript, markdown…) là chunk riêng nạp sau (NFR-09, AC-16-01).
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { preloadable } from '../preloadable.tsx';

const { component: SessionsBody, preload } = preloadable(() => import('./SessionsBody.tsx'));
export { preload };

export default function SessionsScreen() {
  const { t } = useTranslation('f16');
  return (
    <>
      <h1 className="visually-hidden">{t('screen.sessions')}</h1>
      <Suspense fallback={<p role="status">{t('common:status.loading')}</p>}>
        <SessionsBody />
      </Suspense>
    </>
  );
}
