// Màn thẻ nháp (F17 R44; T-17-87): xem trọn, sửa, bỏ chọn từng thẻ. Phần gửi lên trạm và tiến độ do `create` đưa vào (R45, T-17-88).
import { CARD_LIMITS, MAX_REQUEST_CHARS, type Card, type DraftProblem, type DraftSend, type DraftSource } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { CHAT_WORKFLOW_ID } from '../../../dialogs/new-session/model.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { useDraft } from '../../../shell/drafts.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { useBoardEvents } from '../useBoard.ts';
import type { OpenedDrafts } from './draft-actions.ts';
import { DraftCardItem } from './DraftCardItem.tsx';
import { brokenChosen, chooseDraft, draftRows, draftsToCreate, editDraft, resetDraft, type DraftEdits, type DraftToCreate, type SendItem } from './drafts-model.ts';

export interface DraftCreate {
  /** Lần tạo gần nhất từ danh sách này; `null` = chưa tạo. */
  send: DraftSend | null;
  /** Thanh cuối màn. `blocked`: vì sao chưa tạo được do thẻ, `null` = các thẻ đều dùng được. `back`: nút quay lại, đứng cùng hàng nút của thanh. */
  bar(p: { cards: readonly DraftToCreate[]; blocked: string | null; back: ReactNode }): ReactNode;
  created(item: SendItem): ReactNode;
}
export interface DraftsViewProps {
  projectId: string;
  drafts: OpenedDrafts;
  create?: DraftCreate;
  onClose(): void;
}

const NO_EDITS: DraftEdits = {};
/** Nằm dưới `projects/<id>/` để tính vào số bản nháp của project và mất theo khi gỡ project (F12 R25). */
const editsKey = (projectId: string, s: DraftSource, version = '') =>
  `projects/${projectId}/card-drafts/${s.kind === 'chat' ? `${s.sessionId}/${s.stepRunId}/${s.turn}` : `${s.hash}/${version}`}`;

function useProblemTexts(): (p: DraftProblem) => string {
  const { t, i18n } = useTranslation('f17');
  const n = (v: number) => new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi')).format(v);
  return ({ field, reason }) => {
    if (reason === 'unknown_workflow') return t('drafts.error.workflow');
    if (reason === 'total_too_long') return t('drafts.error.total', { max: n(MAX_REQUEST_CHARS) });
    if (field === 'title') return t('form.titleError', { max: n(CARD_LIMITS.title) });
    if (field === 'request') return t('form.requestError', { max: n(CARD_LIMITS.request) });
    if (field === 'criteria') return t('form.criteriaError', { lines: CARD_LIMITS.criteria, max: n(CARD_LIMITS.criterion) });
    return t('drafts.error.workflow');
  };
}

/** Bảng và workflow để so tiêu đề và kiểm thẻ. Chưa nối trạm hay chưa ghép project thì vẫn xem và sửa được (AC-17-57). */
function useDraftFacts(projectId: string) {
  const engine = useEngine();
  useBoardEvents();
  const board = useQuery(engineQuery(engine, 'board.get', { projectId }));
  const flows = useQuery(engineQuery(engine, 'workflow.list', { projectId }));
  const workflows = flows.data?.items.filter((w) => w.id !== CHAT_WORKFLOW_ID).map((w) => [w.id, `${visibleName(w.title)} (${w.id})`] as const);
  const cards: readonly Card[] = board.data?.board?.cards.map((c) => c.card) ?? [];
  const members = new Map(board.data?.board?.members.map((m) => [m.id, visibleName(m.name)]));
  return { cards, members, projectKey: board.data?.board?.project.key ?? '', workflows, loading: board.isPending || flows.isPending, failed: flows.isError };
}

export function DraftsView({ projectId, drafts: { source, cards, latest, version }, create, onClose }: DraftsViewProps) {
  const { t, i18n } = useTranslation('f17');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  const facts = useDraftFacts(projectId);
  const stored = useDraft<DraftEdits>(editsKey(projectId, source, version), NO_EDITS);
  const problemText = useProblemTexts();
  const rows = draftRows({
    cards, edits: stored.value, locale: isLanguage(i18n.language) ? i18n.language : 'vi', board: facts.cards,
    workflows: facts.workflows ? new Set(facts.workflows.map(([id]) => id)) : null, send: create?.send ?? null,
  });
  const broken = brokenChosen(rows);
  const blocked = facts.loading ? t('common:status.loading') : facts.failed ? t('drafts.noWorkflows') : broken > 0 ? t('drafts.brokenChosen', { count: broken }) : null;
  // Phím Esc lúc đang chọn chữ của bộ gõ là để bỏ chữ đó, không phải đóng màn.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) onClose();
  };
  const back = (
    <button type="button" className="sh-btn" onClick={onClose}>
      {t(source.kind === 'chat' ? 'drafts.back' : 'table.backToMatch')}
    </button>
  );
  return (
    <section className="dr-view" aria-labelledby="dr-title" onKeyDown={onKeyDown}>
      <h2 id="dr-title" ref={title} tabIndex={-1}>
        {t('drafts.count', { count: cards.length })}
      </h2>
      <p className="sh-hint">{t(latest ? 'drafts.intro' : 'drafts.oldIntro')}</p>
      <ol className="dr-list">
        {rows.map((row) => (
          <DraftCardItem
            key={row.index}
            row={row}
            readOnly={!latest}
            projectKey={facts.projectKey}
            members={facts.members}
            workflows={facts.workflows ?? []}
            problemText={problemText}
            created={row.sent && create?.created(row.sent)}
            onCheck={(on) => stored.set((e) => chooseDraft(e, row, on))}
            onEdit={(key, value) => stored.set((e) => editDraft(e, row, key, value))}
            onReset={() => stored.set((e) => resetDraft(e, row))}
          />
        ))}
      </ol>
      <div className="dr-bar">
        {latest && create ? create.bar({ cards: draftsToCreate(rows), blocked, back }) : back}
      </div>
    </section>
  );
}
