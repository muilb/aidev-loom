// Danh sách workflow nên có trong hội thoại (F05 R14, AC-05-30; T-05-54). Mỗi mục có nút soạn riêng, mỗi lần bấm là một lượt "Soạn workflow" ra một
// bản nháp; không mục nào tự được soạn hay lưu. Chữ trong danh sách là của AI.
import type { KitListRead, WorkflowKitEntry, WorkflowKitList } from '@aidev/contracts';
import { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { BrokenReply } from '../../sessions/transcript/BrokenReply.tsx';
import { type KitChat, WorkflowDraftContext, type WorkflowDraftActions } from '../ai-draft/draft-context.ts';
import { TOO_LONG, useKitRequest } from './useKitRequest.ts';
import { type KitListState, useKitList } from './useKitList.ts';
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
  /** null = chỉ để xem. */
  draft: ((item: WorkflowKitEntry) => Promise<void>) | null;
  disabled: boolean;
  /** Tin của chính mục này đang gửi. */
  sending: boolean;
  errors: readonly string[];
}

function Item({ item, draft, disabled, sending, errors }: ItemProps) {
  const { t } = useTranslation('f05');
  const wrong = useShown(errors);
  const [failed, setFailed] = useState<string | null>(null);
  const start = async () => {
    setFailed(null);
    try {
      await draft?.(item);
    } catch (err) {
      const { code, reason } = toApiError(err);
      setFailed(reason === TOO_LONG ? t('aiKit.itemTooLong') : t('aiBlock.fixFailed', { code }));
    }
  };
  const title = visibleCode(item.title);
  return (
    <li>
      <p>
        <strong>{title}</strong> <code>{item.id}</code>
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
      {draft && item.fit !== 'none' && (
        <button type="button" className="sh-btn" aria-label={t('aiKit.draftOne', { title })} aria-busy={sending} disabled={disabled} onClick={() => void start()}>
          {t(sending ? 'aiKit.sending' : 'aiKit.draft')}
        </button>
      )}
      {failed !== null && (
        <p className="sh-error-line" role="alert">
          {failed}
        </p>
      )}
    </li>
  );
}

function CheckFailed({ state }: { state: KitListState }) {
  const { t } = useTranslation('f05');
  return (
    <p className="sh-error-line" role="alert">
      {t('aiKit.checkFailed', { code: toApiError(state.error).code })}{' '}
      <button type="button" className="sh-btn" onClick={state.retry}>
        {t('list.retry')}
      </button>
    </p>
  );
}

function Ready({ list: written, latest, chat, ask }: { list: WorkflowKitList; latest: boolean; chat: KitChat; ask: WorkflowDraftActions['ask'] }) {
  const { t } = useTranslation('f05');
  const state = useKitList(written, chat);
  const { list, errors, inRepo } = state;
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
  const draft = ({ id, title, does, files, after }: WorkflowKitEntry) => {
    const attached = files.filter((f) => !inRepo.has(f));
    const lines = [
      t('aiKit.message.draft', { id, title, does }),
      ...(attached.length > 0 ? [t('aiKit.message.attached', { files: attached.join(', ') })] : []),
      ...(after.length > 0 ? [t('aiKit.message.after', { ids: after.join(', ') })] : []),
    ];
    return ask(lines.join('\n'), files.filter((f) => inRepo.has(f)));
  };
  return (
    <>
      <div className="dr-block wf-aikit" role="group" aria-label={t('aiKit.list')}>
        <p>{t('aiKit.list')}</p>
        <p className="sh-hint">{latest ? t('aiKit.pickOne') : t('aiKit.old')}</p>
        <ol>
          {list.workflows.map((item, i) => (
            <Item
              key={i}
              item={item}
              draft={latest ? (it) => alone(i, () => draft(it)) : null}
              disabled={!free.canSend || errors === null || errors.some((e) => e.item === i)}
              sending={busy === i}
              errors={(errors ?? []).flatMap((e) => (e.item === i ? [e.text] : []))}
            />
          ))}
        </ol>
        {state.error !== null && <CheckFailed state={state} />}
      </div>
      {errors !== null && errors.length > 0 && <Broken errors={errors.map((e) => e.text)} inItems latest={latest} chat={{ ...free, send: (...m) => alone('fix', () => chat.send(...m)) }} />}
    </>
  );
}

export default function KitListRow({ read, latest }: { read: Exclude<KitListRead, { state: 'none' }>; latest: boolean }) {
  const { t } = useTranslation('f05');
  const actions = useContext(WorkflowDraftContext);
  if (!actions?.kit) return null;
  if (read.state === 'ready') return <Ready list={read.list} latest={latest} chat={actions.kit} ask={actions.ask} />;
  const lines = read.problems.map((p) => (p.reason !== 'field' ? t(`aiKit.block.${p.reason}`) : p.field === '' ? t('aiKit.block.shape') : t('aiBlock.problem.field', { field: visibleCode(p.field) })));
  return <Broken errors={lines} latest={latest} chat={actions.kit} />;
}
