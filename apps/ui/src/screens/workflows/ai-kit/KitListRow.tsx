// Danh sách workflow nên có trong hội thoại (F05 R14, AC-05-30; T-05-54). Mỗi mục có nút soạn riêng, mỗi lần bấm là một lượt "Soạn workflow" ra một
// bản nháp; không mục nào tự được soạn hay lưu. Mỗi mục ghi đã làm tới đâu (AC-05-32; T-05-56). Chữ trong danh sách là của AI.
import type { KitListRead, WorkflowKitEntry, WorkflowKitList } from '@aidev/contracts';
import { useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { BrokenReply } from '../../sessions/transcript/BrokenReply.tsx';
import { type KitChat, WorkflowDraftContext, type WorkflowDraftActions } from '../ai-draft/draft-context.ts';
import type { DraftRef } from '../ai-draft/draft-ref.ts';
import { KitChanged } from './KitChanged.tsx';
import { CHANGED, TOO_LONG, useKitRequest } from './useKitRequest.ts';
import { type KitListState, useKitList } from './useKitList.ts';
import { type ItemState, useKitProgress } from './useKitProgress.ts';
import './ai-kit.css';

/** Số lỗi hiện ở một mục hay một khối, và số lỗi gửi cho agent; còn lại chỉ báo số. */
const SHOWN = 8;

function useShown(all: readonly string[]): string[] {
  const { t } = useTranslation('f05');
  return all.length > SHOWN ? [...all.slice(0, SHOWN), t('aiBlock.more', { count: all.length - SHOWN })] : [...all];
}

/** `inItems`: lỗi đã ghi ở từng mục, nên ở đây không nhắc lại. */
function Broken({ errors, inItems = false, latest, chat }: { errors: readonly string[]; inItems?: boolean; latest: boolean; chat: KitChat }) {
  const { t } = useTranslation('f05');
  const { fixList } = useKitRequest(chat);
  const lines = useShown(errors);
  return (
    <BrokenReply
      text={{ title: t(inItems ? 'aiKit.brokenItems' : 'aiKit.broken'), fix: t('aiBlock.fix'), failed: (code) => t('aiBlock.fixFailed', { code }) }}
      lines={inItems ? [] : lines}
      latest={latest}
      canSend={chat.canSend}
      onFix={() => fixList([t('aiKit.fixMessage'), ...lines.map((l) => `- ${l}`)].join('\n'))}
    />
  );
}

interface ItemProps {
  item: WorkflowKitEntry;
  /** Đã làm tới đâu; null = chưa biết, hoặc mục không soạn được. */
  at: ItemState | null;
  /** null = chỉ để xem. */
  acts: { draft(item: WorkflowKitEntry): Promise<void>; skip(item: WorkflowKitEntry, on: boolean): Promise<void> } | null;
  /** Chưa soạn được. */
  disabled: boolean;
  /** Chưa bỏ qua hay đưa lại được. */
  locked: boolean;
  /** Tin của chính mục này đang gửi. */
  sending: boolean;
  errors: readonly string[];
}

function State({ at, id }: { at: ItemState; id: string }) {
  const { t } = useTranslation('f05');
  return <span className={`wf-aikit-state is-${at.state}`}>{at.state === 'saved' && at.savedAs !== id ? t('aiKit.state.savedAs', { id: at.savedAs }) : t(`aiKit.state.${at.state}`)}</span>;
}

function Item({ item, at, acts, disabled, locked, sending, errors }: ItemProps) {
  const { t } = useTranslation('f05');
  const wrong = useShown(errors);
  const [failed, setFailed] = useState<string | null>(null);
  const run = async (work: Promise<void> | undefined, other: 'aiBlock.fixFailed' | 'aiKit.progressFailed') => {
    setFailed(null);
    try {
      await work;
    } catch (err) {
      const { code, reason } = toApiError(err);
      setFailed(reason === TOO_LONG ? t('aiKit.itemTooLong') : reason === CHANGED ? t('aiKit.changed') : t(other, { code }));
    }
  };
  const title = visibleCode(item.title);
  const again = at?.state === 'draft';
  const skipped = at?.state === 'skipped';
  return (
    <li className={skipped ? 'is-skipped' : undefined}>
      <p>
        <strong>{title}</strong> <code>{item.id}</code> {at && <State at={at} id={item.id} />}
      </p>
      <p>{visibleCode(item.does)}</p>
      <p className="sh-hint">{t('aiKit.files', { files: item.files.map(visibleCode).join(', ') })}</p>
      {item.after.length > 0 && <p className="sh-hint">{t('aiKit.after', { ids: item.after.map(visibleName).join(', ') })}</p>}
      <p className={item.fit === 'fit' ? 'sh-hint' : 'sh-warn-line'}>
        {t(`aiKit.fit.${item.fit}`)} {visibleCode(item.reason)}
      </p>
      {wrong.map((text, i) => (
        <p key={i} className="sh-error-line">
          {text}
        </p>
      ))}
      {acts && item.fit !== 'none' && at?.state !== 'saved' && (
        <div className="wf-aikit-place">
          {!skipped && (
            <button type="button" className="sh-btn" aria-label={t(again ? 'aiKit.draftAgainOne' : 'aiKit.draftOne', { title })} aria-busy={sending} disabled={disabled} onClick={() => void run(acts.draft(item), 'aiBlock.fixFailed')}>
              {t(sending ? 'aiKit.sending' : again ? 'aiKit.draftAgain' : 'aiKit.draft')}
            </button>
          )}
          {!(at?.state === 'draft' && at.gone) && <button key="skip" type="button" className="sh-btn" aria-label={t(skipped ? 'aiKit.restoreOne' : 'aiKit.skipOne', { title })} disabled={locked} onClick={() => void run(acts.skip(item, !skipped), 'aiKit.progressFailed')}>
            {t(skipped ? 'aiKit.restore' : 'aiKit.skip')}
          </button>}
        </div>
      )}
      {failed !== null && (
        <p className="sh-error-line" role="alert">
          {failed}
        </p>
      )}
    </li>
  );
}

function CheckFailed({ text, state }: { text: 'aiKit.checkFailed' | 'aiKit.progressFailed'; state: Pick<KitListState, 'error' | 'retry'> }) {
  const { t } = useTranslation('f05');
  return (
    <p className="sh-error-line" role="alert">
      {t(text, { code: toApiError(state.error).code })}{' '}
      <button type="button" className="sh-btn" onClick={state.retry}>
        {t('list.retry')}
      </button>
    </p>
  );
}

type At = Omit<DraftRef, 'sessionId'>;

function Ready({ list: written, latest, at, chat, ask }: { list: WorkflowKitList; latest: boolean; at: At; chat: KitChat; ask: WorkflowDraftActions['ask'] }) {
  const { t } = useTranslation('f05');
  const state = useKitList(written, chat);
  const { list, inRepo } = state;
  const progress = useKitProgress({ sessionId: chat.sessionId, ...at });
  // Mục đã lưu hay đã bỏ qua là xong việc: file của nó có mất sau đó cũng không phải lỗi cần sửa.
  const errors = state.errors?.filter((e) => !['saved', 'skipped'].includes(progress.of(list.workflows[e.item]?.id ?? '').state)) ?? null;
  /** Mục đang gửi, hoặc `fix` khi đang nhờ sửa: mỗi lúc chỉ một tin, nên cả danh sách khoá lại. */
  const [busy, setBusy] = useState<number | 'fix' | null>(null);
  const alone = async (who: number | 'fix', work: () => Promise<void>) => {
    setBusy(who);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };
  const free: KitChat = { ...chat, canSend: chat.canSend && busy === null };
  const notice = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Nút "Làm tiếp" mất theo câu báo: đưa bàn phím về danh sách, trừ khi người dùng đã sang chỗ khác. */
  const toList = () => void ((document.activeElement === document.body || notice.current?.contains(document.activeElement)) && box.current?.focus({ preventScroll: true }));
  const begin = () => progress.start([...inRepo], list.workflows.map((w) => w.id));
  /** Kit đã đổi mà người dùng chưa chọn đọc lại hay làm tiếp: chưa gửi gì, đưa tới câu báo ở đầu danh sách, vì chat thường đang cuộn ở cuối. */
  const stopped = () => {
    if (progress.changed.length === 0) return false;
    notice.current?.scrollIntoView({ block: 'center' });
    notice.current?.focus({ preventScroll: true });
    return true;
  };
  const draft = async ({ id, title, does, files, after }: WorkflowKitEntry) => {
    const attached = files.filter((f) => !inRepo.has(f));
    const lines = [
      t('aiKit.message.draft', { id, title, does }),
      ...(attached.length > 0 ? [t('aiKit.message.attached', { files: attached.join(', ') })] : []),
      ...(after.length > 0 ? [t('aiKit.message.after', { ids: after.join(', ') })] : []),
    ];
    try {
      await begin();
      await ask(lines.join('\n'), files.filter((f) => inRepo.has(f)));
    } catch (err) {
      // File vừa mất: câu báo kit đã đổi phải hiện ngay, không chờ lần quay lại cửa sổ.
      if (toApiError(err).reason === CHANGED) await progress.recheck();
      throw err;
    }
    await progress.drafting(id);
  };
  const skip = async ({ id }: WorkflowKitEntry, on: boolean) => {
    await begin();
    await progress.skip(id, on);
  };
  return (
    <>
      <div ref={box} tabIndex={-1} className="dr-block wf-aikit" role="group" aria-label={t('aiKit.list')}>
        <p>{t('aiKit.list')}</p>
        {latest && <KitChanged at={notice} progress={progress} list={list} chat={free} onDone={toList} />}
        <p className="sh-hint">{latest ? t('aiKit.pickOne') : t('aiKit.old')}</p>
        <ol>
          {list.workflows.map((item, i) => (
            <Item
              key={i}
              item={item}
              at={progress.ready && item.fit !== 'none' ? progress.of(item.id) : null}
              acts={latest ? { draft: async (it) => void (stopped() || (await alone(i, () => draft(it)))), skip } : null}
              disabled={!free.canSend || !progress.ready || errors === null || errors.some((e) => e.item === i)}
              locked={!progress.ready || errors === null || busy !== null}
              sending={busy === i}
              errors={(errors ?? []).flatMap((e) => (e.item === i ? [e.text] : []))}
            />
          ))}
        </ol>
        {state.error !== null && <CheckFailed text="aiKit.checkFailed" state={state} />}
        {progress.error !== null && <CheckFailed text="aiKit.progressFailed" state={progress} />}
      </div>
      {errors !== null && errors.length > 0 && <Broken errors={errors.map((e) => e.text)} inItems latest={latest} chat={{ ...free, send: (...m) => alone('fix', () => chat.send(...m)) }} />}
    </>
  );
}

export default function KitListRow({ read, latest, at }: { read: Exclude<KitListRead, { state: 'none' }>; latest: boolean; at: At }) {
  const { t } = useTranslation('f05');
  const actions = useContext(WorkflowDraftContext);
  if (!actions?.kit) return null;
  if (read.state === 'ready') return <Ready list={read.list} latest={latest} at={at} chat={actions.kit} ask={actions.ask} />;
  const lines = read.problems.map((p) => (p.reason !== 'field' ? t(`aiKit.block.${p.reason}`) : p.field === '' ? t('aiKit.block.shape') : t('aiBlock.problem.field', { field: visibleCode(p.field) })));
  return <Broken errors={lines} latest={latest} chat={actions.kit} />;
}
