// Nút chép kế hoạch ra Markdown để bàn với nhóm (F17 R37; T-17-79).
import type { BoardSnapshot, SprintPlan } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { planMarkdown } from './plan-markdown.ts';
import type { PlanRowData } from './plan-model.ts';

export interface CopyPlanProps {
  plan: SprintPlan;
  rows: readonly PlanRowData[];
  board: BoardSnapshot;
}

function useMarkdown({ plan: { sprint }, rows, board }: CopyPlanProps): string {
  const { t, i18n } = useTranslation('f17');
  const names = new Map(board.members.map((m) => [m.id, m.name]));
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const goal = sprint.goal.trim();
  return planMarkdown({
    title: sprint.name.trim() || t('plan.title'),
    facts: [
      { label: t('sprint.startsOn'), text: sprint.startsOn ?? t('detail.none') },
      { label: t('sprint.endsOn'), text: sprint.endsOn ?? t('detail.none') },
      ...(goal === '' ? [] : [{ label: t('sprint.goal'), text: goal }]),
    ],
    cards: rows.flatMap(({ item, card, state }) =>
      card === undefined || state.state === 'gone' ? [] : [{
        code: `${board.project.key}-${card.number}`,
        title: card.title,
        notes: [
          `${item.size === null ? t('plan.noSize') : t('card.size', { size: item.size })} · ${item.assigneeId === null ? t('card.noAssignee') : t('card.assignee', { name: names.get(item.assigneeId) ?? t('log.formerMember') })}`,
          ...(state.gaps.length > 0 ? [`${t('plan.missing')} ${list.format(state.gaps.map((g) => t(`gap.${g}`)))}`] : []),
        ],
      }]),
  });
}

export function CopyPlan(props: CopyPlanProps) {
  const { t } = useTranslation('f17');
  const text = useMarkdown(props);
  /** Chữ đã chép; kế hoạch đổi thì câu "đã chép" không còn đúng. */
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const copy = async () => {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(text);
      setCopied({ text, ok: true });
    } catch {
      setCopied({ text, ok: false });
    }
  };
  return (
    <>
      <span role="status" className="sh-hint">{copied?.text === text && t(copied.ok ? 'plan.copied' : 'plan.copyFailed')}</span>
      <button type="button" className="sh-btn" disabled={props.rows.length === 0} onClick={() => void copy()}>
        {t('plan.copy')}
      </button>
    </>
  );
}
