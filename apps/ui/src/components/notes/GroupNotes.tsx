// Nút "Nhờ AI gom nhóm" và các gợi ý (F15 R38, §5; T-15-44). Dùng chung cho tab Ghi nhớ tạm và màn Đóng sprint: nơi gọi giữ `useGrouping`, danh sách
// ghi nhớ, và việc lưu khi nhận.
import { MEMORY_NOTE_LIMITS, type MemoryNote } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import type { PickNote } from './lesson-pick.ts';
import { Parts } from './NoteDetail.tsx';
import type { Explain } from './NoteForm.tsx';
import { shown, useNoteText } from './note-text.ts';
import { isUnder, type GroupingApi, type NoteGroup } from './useGrouping.ts';
import './notes.css';

/** `notes`: các ghi nhớ sẽ gửi. `groups`, `gone`: gợi ý còn dùng được, kể cả cái đã nhận, và số đã bỏ vì ghi nhớ vừa đổi. */
export function GroupAsk({ api, notes, groups, gone, onShow }: { api: GroupingApi; notes: readonly PickNote[]; groups: readonly NoteGroup[]; gone: number; onShow(): void }) {
  const { t } = useTranslation('f15');
  const { state, agent, agentError, news } = api;
  const found = groups.filter((g) => g.undo === undefined).length;
  const box = useRef<HTMLDivElement>(null);
  const running = state.at === 'running';
  // Nút vừa bấm đổi thành nút khác (NFR-09).
  const keep = (fn: () => void) => () => (box.current?.focus(), fn());
  if (notes.length < 2 && state.at === 'idle' && groups.length === 0) return null;
  return (
    <div ref={box} className="nt-ask" tabIndex={-1}>
      {agentError !== null ? (
        <p className="sh-warn-line">{t('notes.ai.agentError', { code: agentError })} <button type="button" className="sh-btn" onClick={api.retryAgent}>{t('list.retry')}</button></p>
      ) : agent === null ? (
        <p className="sh-hint">{t('notes.ai.noAgent')}</p>
      ) : (
        agent && <p className="sh-hint">{t('notes.ai.send', { count: Math.min(notes.length, MEMORY_NOTE_LIMITS.lessons), provider: agent.provider, model: agent.model })}</p>
      )}
      <div className="nt-actions">
        {running
          ? <button type="button" className="sh-btn" onClick={keep(api.stop)}>{t('notes.ai.stop')}</button>
          : <button type="button" className="sh-btn" disabled={!agent || agentError !== null || notes.length < 2} onClick={keep(() => api.ask(notes))}>{t('notes.ai.ask')}</button>}
        {groups.length > 0 && <button type="button" className="sh-btn" onClick={onShow}>{t('notes.ai.show')}</button>}
        <span role="status">
          {running && t('notes.ai.running')}
          {state.at === 'stopped' && t('notes.ai.stopped')}
          {state.at === 'done' && state.total === 0 && t('notes.ai.none')}
          {found > 0 ? t('notes.ai.found', { count: found }) : gone > 0 && t('notes.ai.gone', { count: gone })}
          {news?.at === 'kept' && t('notes.ai.kept')}
        </span>
      </div>
      {news?.at === 'failed' && <p className="sh-error-line" role="alert">{news.text ?? t('notes.ai.acceptFailed', { code: news.code })}</p>}
      {state.at === 'failed' && <p className="sh-error-line" role="alert">{t(`notes.ai.error.${state.error.kind}`, { code: state.error.code })}</p>}
    </div>
  );
}

interface GroupCardProps {
  group: NoteGroup;
  notes: readonly PickNote[];
  /** Ghi nhớ sẽ nhận chữ gộp. */
  target: MemoryNote | undefined;
  /** Nhóm nhận sau cũng ghi vào ghi nhớ đó. */
  under: boolean;
  /** Ở màn Đóng sprint: các nút làm mất chữ cũ khác tab Ghi nhớ tạm. */
  inSprint: boolean;
  explain?: Explain | undefined;
  onAccept(group: NoteGroup): Promise<void>;
  onUndo(group: NoteGroup): Promise<void>;
  onSkip(group: NoteGroup): void;
}

function GroupCard({ group, notes, target, under, inSprint, explain, onAccept, onUndo, onSkip }: GroupCardProps) {
  const { t } = useTranslation('f15');
  const textOf = useNoteText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: (g: NoteGroup) => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work(group);
    } catch (err) {
      setError(explain?.(err) ?? t('notes.ai.acceptFailed', { code: toApiError(err).code }));
    } finally {
      setBusy(false);
    }
  };
  const from = group.noteIds.flatMap((id) => notes.find((n) => n.note.id === id) ?? []);
  const { content } = group;
  return (
    <li className="sh-card nt-pair">
      <section>
        <h3>{t('notes.ai.from')}</h3>
        {from.map(({ note }) => {
          const old = group.undo?.target === note.id ? { ...note, content: group.undo.before } : note;
          return <div key={note.id} className="nt-orig"><p><bdi className="nt-title">{shown(textOf(old).title)}</bdi></p><Parts note={old} /></div>;
        })}
      </section>
      <section>
        <h3>{t('notes.ai.to')}</h3>
        <p><bdi className="nt-title">{shown(content.title)}</bdi></p>
        {target && <Parts note={{ ...target, content, stop: null }} />}
        {group.undo === undefined && target && <p className="sh-hint">{t('notes.ai.acceptHint', { title: shown(textOf(target).title) })} {t(inSprint ? 'notes.ai.lostSprint' : 'notes.ai.lostTab')}</p>}
        {error !== null && <p className="sh-error-line" role="alert">{error}</p>}
        <div className="nt-actions">
          {group.undo ? (
            <>
              <span className="sh-badge">{t('notes.ai.accepted')}</span>
              <button type="button" className="sh-btn" disabled={busy || under} onClick={() => void run(onUndo)}>{t('notes.unmerge')}</button>
              {under && <span className="sh-hint">{t('notes.ai.under')}</span>}
            </>
          ) : (
            <>
              <button type="button" className="sh-btn sh-btn-primary" disabled={busy} onClick={() => void run(onAccept)}>{t('notes.ai.accept')}</button>
              <button type="button" className="sh-btn" disabled={busy} onClick={() => onSkip(group)}>{t('notes.ai.skip')}</button>
            </>
          )}
        </div>
      </section>
    </li>
  );
}

export interface GroupListProps extends Omit<GroupCardProps, 'group' | 'target' | 'under'> {
  groups: readonly NoteGroup[];
  /** Số gợi ý đã bỏ vì ghi nhớ trong đó vừa đổi. */
  gone: number;
  targetOf(group: NoteGroup): MemoryNote | undefined;
}

export function GroupList({ groups, gone, targetOf, ...card }: GroupListProps) {
  const { t } = useTranslation('f15');
  const box = useRef<HTMLElement>(null);
  useEffect(() => void box.current?.focus(), []);
  // Nút vừa bấm mất theo gợi ý, hoặc đổi thành nút khác: đưa con trỏ về khung trước (NFR-09).
  const keep = <T,>(fn: (g: NoteGroup) => T) => (g: NoteGroup): T => (box.current?.focus(), fn(g));
  return (
    <article ref={box} className="nt-detail" aria-label={t('notes.ai.title')} tabIndex={-1}>
      <h2>{t('notes.ai.title')}</h2>
      {gone > 0 && <p className="sh-hint" role="status">{t('notes.ai.gone', { count: gone })}</p>}
      <ul className="nt-groups">
        {groups.map((g) => <GroupCard key={g.noteIds.join()} group={g} target={targetOf(g)} under={isUnder(g, groups)} {...card} onAccept={keep(card.onAccept)} onUndo={keep(card.onUndo)} onSkip={keep(card.onSkip)} />)}
      </ul>
    </article>
  );
}
