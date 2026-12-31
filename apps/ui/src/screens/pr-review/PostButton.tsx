// Nút "Đăng lên PR" (F10 R21; T-10-65): có khi session bắt đầu từ PR đã kết thúc và có nhận xét. Màn chọn nạp khi mở.
import { type ReviewRunView, type SessionDetail, TERMINAL_STATES } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSessionReviews } from '../sessions/checks/useSessionReviews.ts';
import { NO_EDITS } from './edits.ts';

const PostDialog = lazy(() => import('./PostDialog.tsx').then((m) => ({ default: m.PostDialog })));

const hasFindings = (run: ReviewRunView): boolean => Boolean(run.self?.findings.length || run.output?.reviewers.some((r) => r.findings.length > 0));

export function PostButton({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f10');
  const reviews = useSessionReviews(session.id);
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState(NO_EDITS);
  if (!TERMINAL_STATES.includes(session.state) || !reviews.data?.some(hasFindings)) return null;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button type="button" className="sh-btn">{t('post.open')}</button></Dialog.Trigger>
      {open && <Suspense fallback={<span role="status">{t('common:status.loading')}</span>}><PostDialog sessionId={session.id} edits={edits} onEdits={setEdits} /></Suspense>}
    </Dialog.Root>
  );
}
