// Dòng git khi không có link PR `https://` (F03 R1c, F10 §5–R6; T-03-14, T-03-29): đọc `pr_created` mới nhất và `pushed`
// đi cùng nó. `compare` hiện ở `PrCompare.tsx`. `local` là repo không có remote nên chưa đẩy; dữ liệu Phase 2 cũng ghi `local` khi đã
// đẩy mà không suy được trang web của host: phân biệt bằng event `pushed`. Làm mới theo event `pushed` / `pr_created` của topic `session:<id>`, không poll.
import { PrCreatedPayloadSchema, PushedPayloadSchema, type DomainEventView, type Id, type PrCreatedPayload, type PushedPayload } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { PrCompare } from './PrCompare.tsx';

/** Số event mới nhất đọc để tìm `pr_created` (bước `git.pr` là một trong các bước cuối). */
export const PR_EVENT_SCAN = 200;
const PR_REFRESH_EVENTS = new Set(['pushed', 'pr_created']);
const prKey = (sessionId: Id) => ['session.events', sessionId, 'pr_created'] as const;

export interface PrState {
  /** Id của event `pr_created`. */
  id: number;
  pr: PrCreatedPayload;
  /** `pushed` của cùng lượt `git.pr` (ghi ngay trước `pr_created` trong một transaction); null = chưa đẩy. */
  pushed: PushedPayload | null;
}

/** Từ event xếp mới → cũ: `pr_created` mới nhất và `pushed` đứng sau nó (cũ hơn) trước `pr_created` kế tiếp. */
export function latestPr(items: readonly DomainEventView[]): PrState | null {
  const at = items.findIndex((e) => e.type === 'pr_created');
  const created = items[at];
  const pr = PrCreatedPayloadSchema.safeParse(created?.payload);
  if (!created || !pr.success) return null;
  let pushed: PushedPayload | null = null;
  for (const e of items.slice(at + 1)) {
    if (e.type === 'pr_created') break;
    if (e.type !== 'pushed') continue;
    const p = PushedPayloadSchema.safeParse(e.payload);
    if (p.success && p.data.branch === pr.data.branch) pushed = p.data;
    break;
  }
  return { id: created.id, pr: pr.data, pushed };
}

function usePrState(sessionId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        if (events.some((e) => e.type === 'event' && PR_REFRESH_EVENTS.has(e.event.type))) void reread(qc, prKey(sessionId));
      }),
    [engine, qc, sessionId],
  );
  return useQuery({
    queryKey: prKey(sessionId),
    queryFn: async () => latestPr((await engine.call('session.events', { sessionId, order: 'desc', limit: PR_EVENT_SCAN })).items),
    // Event chỉ đến khi header đang hiện; quay lại session đã xem thì cache có thể cũ → đọc lại.
    refetchOnMount: 'always',
  });
}

/** Chữ đến từ repo / remote (branch, URL) hiện qua `visibleName` / `visibleCode` trong `<bdi>`. */
export function PrText({ sessionId }: { sessionId: Id }) {
  const { t } = useTranslation('f03');
  const q = usePrState(sessionId);
  if (!q.data) return null;
  const { id, pr, pushed } = q.data;
  if (pr.kind === 'compare') return <PrCompare sessionId={sessionId} eventId={id} pr={pr} />;
  if (pr.url !== undefined) {
    return (
      <span className="sh-meta">
        {t(`header.git.${pr.kind}Text`)}{' '}
        <bdi>
          <code>{visibleCode(pr.url)}</code>
        </bdi>
      </span>
    );
  }
  if (!pushed) return <span className="sh-meta">{t('header.git.localOnly')}</span>;
  return (
    <span className="sh-meta sh-git-pushed">
      {t('header.git.pushedNoPr')}{' '}
      <bdi>
        <code>{visibleName(pushed.branch)}</code>
      </bdi>{' '}
      {t('header.git.pushedAt', { sha: pushed.sha.slice(0, 7) })} {t('header.git.noPr')}
    </span>
  );
}
