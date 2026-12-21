// Màn Cần bạn (F16 R6, T-16-23): mọi approval / input / quyết định đang chờ người, cũ nhất trước. Bấm một dòng → mở session
// của nó ở màn Sessions, đích là thẻ (`openApproval`, dùng chung với Ctrl+Shift+N); quyết định làm ở thẻ, không ở đây.
import type { ApprovalSummary } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { useCoalescedTopic } from '../../shell/status/useCoalescedTopic.ts';
import { openApproval } from '../../shell/useOpenOldest.ts';
import { useProjects } from '../projects/hooks.ts';
import { useNow } from '../sessions/common/useNow.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { formatDeadline, formatDuration } from './format.ts';
import { usePendingList, type PendingList } from './usePendingList.ts';
import '../sessions/common/controls.css';
import './needs-you.css';

/** `unknown`: chưa đọc được danh sách project nên không kết luận là đã gỡ. */
type ProjectRef = { kind: 'named'; name: string } | { kind: 'none' | 'removed' | 'unknown' };

/** `projects.list` không có project đã gỡ (F12 R4), nên id không có trong danh sách = đã gỡ. */
function useProjectRef(): (projectId: string | null) => ProjectRef {
  const { data } = useProjects();
  return (projectId) => {
    if (projectId === null) return { kind: 'none' };
    if (!data) return { kind: 'unknown' };
    const hit = data.items.find((i) => i.project.id === projectId);
    return hit ? { kind: 'named', name: hit.project.name } : { kind: 'removed' };
  };
}

function Row({ a, project, now, onOpen }: { a: ApprovalSummary; project: ProjectRef; now: number; onOpen(): void }) {
  const { t, i18n } = useTranslation('f16');
  const waited = formatDuration(now - a.createdAt, i18n.language);
  const left = a.expiresAt === null ? null : formatDuration(a.expiresAt - now, i18n.language);
  return (
    <li>
      <button type="button" className="nq-row" onClick={onOpen}>
        <span className="nq-what">
          <span className="nq-kind">{t(`needsYou.kind.${a.kind}`)}</span> <bdi className="nq-name">{visibleName(a.title)}</bdi>
        </span>{' '}
        <span className="nq-where">
          <span>
            {t('needsYou.session')} <bdi>{visibleName(a.sessionTitle)}</bdi>
          </span>{' '}
          <span>
            {t('needsYou.project')} {project.kind === 'named' ? <bdi>{visibleName(project.name)}</bdi> : t(`needsYou.projectState.${project.kind}`)}
          </span>
        </span>{' '}
        <span className="nq-when">
          <span>{waited === null ? t('needsYou.waitedShort') : t('needsYou.waited', { duration: waited })}</span>{' '}
          {a.expiresAt !== null && (
            <span className={a.expiresAt <= now ? 'nq-overdue' : undefined}>
              {a.expiresAt <= now
                ? t('needsYou.overdue', { at: formatDeadline(a.expiresAt, i18n.language) })
                : left === null
                  ? t('needsYou.deadlineSoon', { at: formatDeadline(a.expiresAt, i18n.language) })
                  : t('needsYou.deadline', { at: formatDeadline(a.expiresAt, i18n.language), duration: left })}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Số việc, kèm lời nói rõ đang đếm gì: badge và màn này đếm việc, cây session đếm session đang chờ. */
function Count({ list }: { list: PendingList }) {
  const { t } = useTranslation('f16');
  const total = useCoalescedTopic('approvals', 0, (_s, e) => e.pending);
  const shown = list.items.length;
  let text = t('needsYou.count', { count: shown });
  // Còn trang sau: tổng lấy từ topic của badge; chưa có hoặc chưa kịp khớp thì không đưa số tổng sai.
  if (list.hasMore) text = total > shown ? t('needsYou.countOf', { shown, total }) : t('needsYou.countFirst', { shown });
  return (
    <>
      <p role="status" className="nq-count">
        {text}
      </p>
      <p className="nq-hint">{t('needsYou.countHint')}</p>
    </>
  );
}

function List({ list, onMore }: { list: PendingList; onMore(): void }) {
  const { t } = useTranslation('f16');
  const shell = useShell();
  const projectOf = useProjectRef();
  const now = useNow(shell.activeScreen === 'needsYou', 30_000);
  return (
    <>
      <Count list={list} />
      <ul className="nq-list" aria-label={t('needsYou.list')}>
        {list.items.map((a) => {
          const project = projectOf(a.projectId);
          return (
            <Row
              key={a.id}
              a={a}
              project={project}
              now={now}
              // Project đã gỡ không thành project đang chọn (R5).
              onOpen={() => openApproval(shell, project.kind === 'removed' ? { ...a, projectId: null } : a)}
            />
          );
        })}
      </ul>
      {list.hasMore && (
        <button type="button" className="sh-btn" onClick={onMore}>
          {t('needsYou.more')}
        </button>
      )}
    </>
  );
}

export default function NeedsYouScreen() {
  const { t } = useTranslation('f16');
  const { data, error, refresh, loadMore } = usePendingList();
  return (
    <section className="nq" aria-labelledby="nq-title">
      <h1 id="nq-title">{t('screen.needsYou')}</h1>
      {/* Làm mới lỗi khi đã có danh sách: giữ danh sách, báo lỗi phía trên. */}
      {error && (
        <p role="alert" className="nq-error">
          {t('needsYou.loadFailed', { code: toApiError(error).code })}{' '}
          <button type="button" className="sh-btn" onClick={refresh}>
            {t('needsYou.retry')}
          </button>
        </p>
      )}
      {!data && !error && <p role="status">{t('common:status.loading')}</p>}
      {data?.items.length === 0 && <p role="status">{t('needsYou.empty')}</p>}
      {data && data.items.length > 0 && <List list={data} onMore={loadMore} />}
    </section>
  );
}
