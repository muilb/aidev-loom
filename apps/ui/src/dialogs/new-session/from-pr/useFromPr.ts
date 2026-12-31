// Trạng thái "Bắt đầu từ" của hộp Session mới (F02 R7b, F10 R17–R20; T-10-59). Đổi về branch base thì chỉ tắt: yêu cầu, tham số và lựa chọn workflow
// thường ở kho riêng nên còn nguyên, và không chữ nào của PR được hiện hay gửi.
import { prFilesComplete, PR_SOURCE_LIMITS, prSourceText, type FromPrInput, type PrSource, type PrSourceError, type WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useDraftState, type Draft } from '../draft.ts';
import { engineQuery, type useNewSessionData } from '../hooks.ts';
import type { PrBlock } from '../model.ts';
import { checksLock, isChosen, lastPrWorkflow, pickPrWorkflow, prGroups, prNumberOf, workflowLock, type PrChoices, type PrWorkflowLock } from './model.ts';

interface PrState {
  /** PR thuộc một project: đổi project thì về branch base. */
  projectId: string | null;
  on: boolean;
  prUrl?: string | undefined;
  choices: PrChoices;
  /** Người dùng đã bỏ nội dung thẻ, chỉ dùng PR (F17 R21b). */
  noCard?: true;
  /** Yêu cầu app vừa điền sẵn; người dùng đã sửa thì không đụng tới. */
  filled?: string | undefined;
  workflowId?: string | undefined;
  /** Workflow và đúng bản của PR đã đồng ý cho chạy bước `check`. */
  allowed?: string | undefined;
}

/** Chỉ đọc GitHub khi mở màn chọn hoặc bấm "Đọc lại": quay lại cửa sổ thì không đọc thêm. */
const READ_ONCE = { staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: false } as const;

function usePrReads(projectId: string | null, on: boolean, prUrl: string | undefined, card: { cardId?: string }) {
  const engine = useEngine();
  const id = projectId ?? '';
  const open = useQuery({ ...engineQuery(engine, 'pr.open', { projectId: id }), ...READ_ONCE, enabled: on && prUrl === undefined });
  const read = useQuery({ ...engineQuery(engine, 'pr.source', { projectId: id, prUrl: prUrl ?? '', ...card }), ...READ_ONCE, enabled: on && prUrl !== undefined });
  return { open, read };
}

export interface FromPrOptions {
  data: ReturnType<typeof useNewSessionData>;
  draft: Draft;
  request: string;
  setRequest(v: string): void;
  /** Mở sẵn với PR này và workflow này ("Chạy lại"). */
  prUrl?: string | undefined;
  workflowId?: string | undefined;
  /** Thẻ có PR đó (F17 R21b): nội dung và bình luận đi kèm khi còn chọn đúng PR này. */
  cardId?: string | undefined;
}

function blockOf({ on, prUrl, reading, error, tooLong, incomplete, unconsented }: { on: boolean; prUrl: string | undefined; reading: boolean; error: PrSourceError | 'card' | 'cardGone' | null; tooLong: boolean; incomplete: boolean; unconsented: boolean }): PrBlock | null {
  if (!on) return null;
  if (prUrl === undefined) return 'prMissing';
  if (reading) return 'prReading';
  if (error !== null) return error === 'card' || error === 'cardGone' ? error : 'prUnreadable';
  if (tooLong) return 'prTooLong';
  if (incomplete) return 'prFiles';
  return unconsented ? 'prChecks' : null;
}

/** Lỗi đọc PR đã nằm trong kết quả, nên có thẻ mà truy vấn hỏng thì hỏng ở thẻ: thẻ không còn dùng được, hay chỉ là chưa đọc được. */
const readError = (err: unknown, withCard: boolean) => (!withCard ? 'failed' : toApiError(err).reason === 'no_card' ? 'cardGone' : 'card');

const CARD_ERRORS: ReadonlySet<string | null | undefined> = new Set(['card', 'cardGone', 'no_card', 'card_unreadable']);
/** Thẻ hỏng ở lần đọc (`error`), hay đúng lúc tạo session (`reason` của lỗi tạo). */
const cardFailed = (cardId: string | undefined, error: string | null, reason: string | undefined) => cardId !== undefined && (CARD_ERRORS.has(error) || CARD_ERRORS.has(reason));

const requestFor = (t: TFunction<'f10'>, url: string) => t('start.request', { number: prNumberOf(url) });
/**
 * Mở sẵn với đúng câu app tự điền ("Chạy lại") thì vẫn là chữ app điền: đổi PR hay bỏ PR thì chữ đó đổi theo. Session có thể tạo lúc app
 * dùng ngôn ngữ kia, mà chữ của ngôn ngữ đó không nạp, nên câu ấy có sẵn ở `requestOther`.
 */
function prefill(t: TFunction<'f10'>, url: string, request: string, workflowId: string | undefined): Pick<PrState, 'workflowId' | 'filled'> {
  const auto = [requestFor(t, url), t('start.requestOther', { number: prNumberOf(url) })];
  return { workflowId, ...(auto.includes(request) && { filled: request }) };
}

export function useFromPr({ data, draft, request, setRequest, prUrl: initial, workflowId, cardId }: FromPrOptions) {
  const { t } = useTranslation('f10');
  const { projectId, workflows } = data;
  const autoRequest = (url: string) => requestFor(t, url);
  const prefilled = initial !== undefined && prefill(t, initial, request, workflowId);
  const [saved, setSaved] = useDraftState<PrState>(draft, 'pr', { projectId, on: initial !== undefined, prUrl: initial, choices: {}, ...prefilled });
  const state: PrState = saved.projectId === projectId ? saved : { projectId, on: false, choices: {} };
  // Đổi project thì cả yêu cầu app điền cho PR cũ cũng bỏ, không thì session thường chạy với yêu cầu sai. Chưa đọc xong cài đặt thì chưa biết project.
  const stale = saved.projectId !== projectId && saved.filled !== undefined && !data.settings.isPending;
  useEffect(() => {
    if (!stale) return;
    if (saved.filled !== '' && request === saved.filled) setRequest('');
    setSaved({ projectId, on: false, choices: {} });
  }, [stale]);
  const patch = (p: Partial<PrState>) => setSaved({ ...state, ...p });
  const [last] = useState(lastPrWorkflow);
  const on = state.on && projectId !== null;
  const { prUrl, choices } = state;
  const card = cardId !== undefined && prUrl === initial && !state.noCard ? { cardId } : {};
  const fill = (url: string | undefined): Partial<PrState> => {
    if (request.trim() !== '' && request !== state.filled) return {};
    const filled = url === undefined ? '' : autoRequest(url);
    setRequest(filled);
    return { filled };
  };
  const { open, read } = usePrReads(projectId, on, prUrl, card);

  const view = on && prUrl !== undefined ? read.data : undefined;
  const source: PrSource | null = view?.ok ? view.source : null;
  const groups = useMemo(() => (source ? prGroups(source) : []), [source]);
  const excluded = groups.flatMap((g) => g.items).filter((i) => !isChosen(i, choices)).map((i) => i.id);
  const key = JSON.stringify(excluded);
  const text = useMemo(() => (source ? prSourceText(source, new Set(JSON.parse(key) as string[])) : null), [source, key]);

  const lock = checksLock(source, data.project?.baseBranch ?? null);
  const workflow = on ? pickPrWorkflow(workflows, [state.workflowId, last], lock) : data.workflow;
  const runsChecks = on && workflow?.fromPr?.checks === true;
  // Chưa thấy đủ file thì không đồng ý được (R20, R8b).
  const complete = source !== null && prFilesComplete(source);
  const consent = view?.ok && workflow && complete ? `${workflow.id} ${view.contentHash}` : undefined;
  const allowed = consent !== undefined && state.allowed === consent;
  const error = view?.ok === false ? view.error : read.isError ? readError(read.error, card.cardId !== undefined) : null;
  const input: FromPrInput | undefined = view?.ok && on
    ? { prUrl: view.source.prUrl, headSha: view.source.headSha, contentHash: view.contentHash, excluded, ...card, ...(runsChecks && allowed && { allowChecks: true as const }) }
    : undefined;

  return {
    available: projectId !== null,
    on,
    prUrl,
    source,
    groups,
    choices,
    text,
    error,
    open,
    reading: read.isFetching,
    runsChecks,
    allowed,
    input,
    block: blockOf({ on, prUrl, reading: read.isFetching, error, tooLong: text?.tooLong === true, incomplete: runsChecks && !complete, unconsented: runsChecks && !allowed }),
    /** Dữ liệu của form với workflow đang có hiệu lực. */
    data: !on ? data : { ...data, workflow, missingWorkflow: undefined, setWorkflowId: (id: string | undefined) => patch({ workflowId: id }) },
    lockOf: (w: WorkflowSummary): PrWorkflowLock | null => (on ? workflowLock(w, lock) : null),
    over: text?.tooLong ? text.text.length - PR_SOURCE_LIMITS.file : 0,
    setOn(next: boolean) {
      patch({ on: next, ...fill(next ? prUrl : undefined) });
    },
    choosePr(url: string) {
      patch({ prUrl: url, choices: {}, allowed: undefined, ...fill(url) });
    },
    /** Quay lại danh sách. */
    clearPr: () => patch({ prUrl: undefined, choices: {}, allowed: undefined }),
    /** Có khi thẻ hỏng: đọc lại chỉ với PR. */
    dropCard: (reason: string | undefined) => cardFailed(card.cardId, error, reason) ? () => patch({ noCard: true }) : undefined,
    reload: () => void (prUrl === undefined ? open : read).refetch(),
    choose: (c: PrChoices) => patch({ choices: { ...choices, ...c } }),
    allow: (yes: boolean) => patch({ allowed: yes ? consent : undefined }),
  };
}
export type FromPr = ReturnType<typeof useFromPr>;
