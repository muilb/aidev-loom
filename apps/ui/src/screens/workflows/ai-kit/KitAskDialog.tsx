// Hộp "Nhờ AI đọc kit" (F05 R14, AC-05-30, AC-05-31, AC-05-33; T-05-54): kit trong repo chọn theo thư mục, kit ngoài repo đi bằng đính kèm (F18).
// Quá giới hạn thì không gửi gì.
import { ATTACHMENT_LIMITS, WORKFLOW_KIT_LIST_LIMITS } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttachButton, AttachmentArea, discardAttachments, useAttachments, useFileInput } from '../../../components/attachments/index.ts';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useLocale } from '../../../i18n/useLocale.ts';
import { useProviders } from '../../settings/hooks.ts';
import type { KitChat } from '../ai-draft/draft-context.ts';
import { startingPick } from './kit-groups.ts';
import { RepoKit } from './RepoKit.tsx';
import { CHANGED, TOO_LONG, useKitRequest } from './useKitRequest.ts';
import './ai-kit.css';

const PLACES = ['repo', 'attached'] as const;

export interface KitAskDialogProps {
  chat: KitChat;
  /** Các file chọn sẵn; vắng = mọi thứ trong `.claude`. */
  first?: readonly string[] | undefined;
  onSent(): void;
}

function useRepoKit(projectId: string, first?: readonly string[]) {
  const engine = useEngine();
  const q = useQuery({ ...engineQuery(engine, 'workflow.repoSources', { projectId }), staleTime: 0 });
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(first ? new Set(first) : null);
  const files = q.data?.files ?? [];
  // Đọc lại mà file không còn thì cũng không còn được chọn.
  const now = new Set([...(picked ?? startingPick(files))].filter((p) => files.some((f) => f.path === p)));
  return { q, files, picked: now, setPicked, ready: now.size > 0 && now.size <= WORKFLOW_KIT_LIST_LIMITS.files };
}

function useOutsideKit() {
  const engine = useEngine();
  const files = useAttachments('message');
  const items = useRef(files.items);
  items.current = files.items;
  // Đóng hộp mà chưa gửi thì bỏ các bản nháp ở engine.
  useEffect(() => {
    return () => discardAttachments(engine, items.current);
  }, [engine]);
  return files;
}

export default function KitAskDialog({ chat, first, onSent }: KitAskDialogProps) {
  const { t } = useTranslation('f05');
  const locale = useLocale();
  const [place, setPlace] = useState<(typeof PLACES)[number]>('repo');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const repo = useRepoKit(chat.projectId, first);
  const outside = useOutsideKit();
  const input = useFileInput(outside, place === 'attached');
  const providers = useProviders(place === 'attached').data?.items ?? [];
  const request = useKitRequest(chat);

  const submit = async () => {
    setSending(true);
    setError(undefined);
    const sent = place === 'attached' ? outside.take() : [];
    try {
      if (place === 'repo') await request.readRepo(t('aiKit.request', { count: repo.picked.size }), [...repo.picked]);
      else await request.readAttached(t('aiKit.request', { count: sent.length }), sent);
      onSent();
    } catch (err) {
      const { code, reason } = toApiError(err);
      outside.putBack(sent);
      setError(reason === TOO_LONG ? t('aiKit.tooLong') : reason === CHANGED ? t('aiKit.changed') : t('aiBlock.fixFailed', { code }));
      if (reason === CHANGED) void repo.q.refetch();
      setSending(false);
    }
  };
  const ready = place === 'repo' ? repo.ready : outside.state === 'ready';
  return (
    <DialogFrame wide title={t('aiKit.title')} description={t('aiKit.about')} cancel={t('aiKit.cancel')} submit={t('aiKit.submit')} blocked={!ready || sending || !chat.canSend} locked={sending} error={error} onSubmit={() => void submit()}>
      <div role="radiogroup" aria-label={t('aiKit.place')} className="wf-aikit-place">
        {PLACES.map((p) => (
          <label key={p}>
            <input type="radio" name="kit-place" checked={place === p} disabled={sending} onChange={() => setPlace(p)} />
            {t(`aiKit.from.${p}`)}
          </label>
        ))}
      </div>
      {place === 'attached' ? (
        <div className="wf-aikit-files" data-dragging={input.dragging} {...input.bind}>
          <p>
            <AttachButton onFiles={outside.add} disabled={sending} /> {t('aiKit.outside', { files: ATTACHMENT_LIMITS.textsPerInput, chars: ATTACHMENT_LIMITS.messageChars.toLocaleString(locale) })}
          </p>
          <AttachmentArea attachments={outside} input={input} receivers={chat.agent ? [chat.agent] : []} providers={providers} />
          {(outside.limit !== null || outside.tooMany) && <p>{t('aiKit.outsideOver')}</p>}
        </div>
      ) : repo.q.isError && !repo.q.isFetching ? (
        <p className="sh-error-line" role="alert">
          {t('aiKit.listFailed', { code: toApiError(repo.q.error).code })}{' '}
          <button type="button" className="sh-btn" onClick={() => void repo.q.refetch()}>
            {t('list.retry')}
          </button>
        </p>
      ) : repo.q.data ? (
        <RepoKit files={repo.files} left={repo.q.data.left} picked={repo.picked} onPick={repo.setPicked} />
      ) : (
        <p role="status">{t('common:status.loading')}</p>
      )}
    </DialogFrame>
  );
}
