// Cuối màn Lập sprint (F17 R39, §5; T-17-79): khối lượng từng người và phần còn thiếu của cả kế hoạch. Nút đưa đi (T-17-80) đặt ở `children`.
import type { BoardSnapshot, SprintPlan } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { soleAssignee, workloads, type PlanRowData } from './plan-model.ts';
import { planBlocks } from './plan-ready.ts';

export interface PlanFootProps {
  plan: SprintPlan;
  rows: readonly PlanRowData[];
  board: BoardSnapshot;
  me: string | null;
  /** Trần token của một session trên máy này (F12 R9). */
  sessionCap: number;
  children?: ReactNode;
}

const COLUMNS = ['S', 'M', 'L', 'none'] as const;

function Workloads({ rows, board, me, sessionCap }: Omit<PlanFootProps, 'plan' | 'children'>) {
  const { t, i18n } = useTranslation('f17');
  const number = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const names = new Map(board.members.map((m) => [m.id, visibleName(m.name)]));
  const people = workloads(rows, board, me, sessionCap);
  if (people.length === 0) return null;
  return (
    <div>
      <table className="sh-table bd-plan-load-table">
        <caption>
          {t('plan.workload')} <span className="sh-hint">{t('plan.workloadHint')}</span>
        </caption>
        <thead>
          <tr>
            <th scope="col">{t('field.assigneeId')}</th>
            {COLUMNS.map((c) => <th key={c} scope="col">{c === 'none' ? t('plan.noSize') : t('card.size', { size: c })}</th>)}
            <th scope="col">{t('column.doing')}</th>
            <th scope="col">{t('plan.tokens')}</th>
          </tr>
        </thead>
        <tbody>
          {people.map(({ memberId, sizes, doing, tokens }) => (
            <tr key={memberId}>
              <th scope="row">{memberId === null ? t('card.noAssignee') : <bdi>{names.get(memberId) ?? t('log.formerMember')}</bdi>}</th>
              {COLUMNS.map((c) => <td key={c}>{sizes[c]}</td>)}
              <td>{memberId === null ? '' : doing}</td>
              <td>{number.format(tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PlanFoot({ plan, children, ...load }: PlanFootProps) {
  const { t } = useTranslation('f17');
  const { rows, board } = load;
  const sole = soleAssignee(rows);
  const soleName = board.members.find((m) => m.id === sole)?.name;
  // "Vừa đổi" có câu và nút xác nhận riêng ở T-17-80.
  const blocks = planBlocks(plan, rows).filter((b) => b.kind !== 'changed');
  return (
    <div className="bd-plan-foot">
      <Workloads {...load} />
      {sole !== null && <p className="sh-warn-line" role="note">{t('plan.sole', { name: visibleName(soleName ?? t('log.formerMember')) })}</p>}
      <p className="sh-hint">{blocks.length === 0 ? t('plan.complete') : blocks.map((b) => t(`plan.block.${b.kind}`, 'count' in b ? { count: b.count } : {})).join(' ')}</p>
      {children}
    </div>
  );
}
