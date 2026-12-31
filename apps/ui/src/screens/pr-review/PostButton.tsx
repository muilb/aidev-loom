// Nút "Đăng lên PR" (F10 R21; T-10-65): có khi session bắt đầu từ PR đã kết thúc và có nhận xét. Cả phần đăng, gồm chữ, nạp sau (`PrHead`).
import type { ReviewRunView, SessionDetail } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addLaterStrings } from '../../i18n/later.ts';
import ja from '../../locales/ja/later/f10.json' with { type: 'json' };
import vi from '../../locales/vi/later/f10.json' with { type: 'json' };
import { useSessionReviews } from '../sessions/checks/useSessionReviews.ts';
import { NO_EDITS } from './edits.ts';
import { PostDialog } from './PostDialog.tsx';

const hasFindings = (run: ReviewRunView): boolean => Boolean(run.self?.findings.length || run.output?.reviewers.some((r) => r.findings.length > 0));

export function PostButton({ session }: { session: SessionDetail }) {
  const { t, i18n } = useTranslation('f10');
  useState(() => addLaterStrings(i18n, 'f10', { vi, ja }));
  const reviews = useSessionReviews(session.id);
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState(NO_EDITS);
  if (!reviews.data?.some(hasFindings)) return null;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><button type="button" className="sh-btn">{t('post.open')}</button></Dialog.Trigger>
      {open && <PostDialog sessionId={session.id} edits={edits} onEdits={setEdits} />}
    </Dialog.Root>
  );
}
