// Bảng "Agent theo vai trò" ở Settings › Agent (F12 R6, R6b, R6c; T-12-54): mỗi vai trò một hàng, vai trò tuỳ chỉnh ngay dưới vai trò
// gốc của nó. Bảng chỉ hiện giá trị đã lưu; nút "Sửa" mở khung sửa. Mục "đang dùng" lấy từ `agents.resolve` cấp app, không tự tính
// (AC-12-08). Chuỗi rỗng hoặc không mục nào dùng được → cảnh báo ngay tại hàng (AC-12-19).
import type { AgentRef, AgentRole, RoleAssignment, RoleListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useDraftsIn } from '../../shell/drafts.ts';
import { useResolve } from '../projects/hooks.ts';
import { rowStatus, USABLE_STATUSES } from './agent-model.ts';
import { ChainWarning, StatusBadge, type StatusSource } from './ChainRows.tsx';
import { OverriddenBy } from './OverriddenBy.tsx';

export interface RoleRow {
  id: string;
  base: AgentRole;
  /** Tên đầy đủ, dùng cho nút "Sửa" và khung sửa. */
  name: string;
  short: string;
  hint: string;
  custom: boolean;
  /** Chuỗi đang lưu; null = dùng chuỗi của vai trò gốc. */
  chain: readonly AgentRef[] | null;
  options: Pick<RoleAssignment, 'diversity' | 'onUnavailable'>;
  source: { label: string; changed: boolean };
  overriddenBy: RoleListItem['overriddenBy'];
  draftKey: string;
}

function Chain({ row, used, ...status }: { row: RoleRow; used: number } & StatusSource) {
  const { t } = useTranslation('f12');
  if (row.chain === null) return <span className="st-hint">{t('agentSettings.table.baseChain', { base: t(`agentSettings.roleShort.${row.base}`) })}</span>;
  return (
    <>
      <ol className="st-role-chain" aria-label={t('agentSettings.chainOf', { role: row.name })}>
        {row.chain.map((r, i) => {
          const s = rowStatus(r, status.providers, status.allowed, status.readScope);
          return (
            <li key={i}>
              <code>
                {r.provider} / {r.model}
              </code>{' '}
              {/* Kết quả resolve có thể cũ hơn trạng thái provider (vừa đăng xuất): khi đó nói theo trạng thái. */}
              {i === used && USABLE_STATUSES.has(s) ? <span className="st-ok">{t('agentSettings.table.inUse')}</span> : <StatusBadge status={s} />}
            </li>
          );
        })}
      </ol>
      <ChainWarning rows={row.chain} {...status} />
    </>
  );
}

function Row({ row, used, editing, onEdit, ...status }: { row: RoleRow; used: number; editing: boolean; onEdit(id: string, button: HTMLElement): void } & StatusSource) {
  const { t } = useTranslation('f12');
  const unsaved = useDraftsIn(row.draftKey) > 0;
  return (
    <tr data-editing={editing || undefined} data-custom={row.custom || undefined}>
      <th scope="row">
        <strong>{row.short}</strong>{' '}
        {unsaved && (
          <span className="sh-badge" data-tone="warn">
            {t('settings.unsaved')}
          </span>
        )}
        <div className="st-hint">{row.hint}</div>
        <OverriddenBy projects={row.overriddenBy} />
      </th>
      <td>
        <Chain row={row} used={used} {...status} />
        {row.options.diversity === 'none' && <p className="st-warn">{t('agentSettings.reviewer.noneActive')}</p>}
      </td>
      <td>{row.base === 'assistant' && !row.custom ? '—' : t(`agentSettings.table.onError.${row.options.onUnavailable ?? 'fail'}`)}</td>
      <td className={row.source.changed ? undefined : 'st-hint'}>{row.source.label}</td>
      <td>
        <button type="button" className="sh-btn" aria-label={t('agentSettings.table.editRole', { role: row.name })} aria-expanded={editing} onClick={(e) => onEdit(row.id, e.currentTarget)}>
          {t('agentSettings.table.edit')}
        </button>
      </td>
    </tr>
  );
}

export function RoleTable({ rows, editing, onEdit, label, ...status }: { rows: readonly RoleRow[]; editing: string | null; onEdit(id: string, button: HTMLElement): void; label: string } & StatusSource) {
  const { t } = useTranslation('f12');
  const resolved = useResolve(undefined).data?.roles ?? [];
  /** Vị trí mục được chọn: các mục đứng trước nó đều nằm trong `skipped`. */
  const usedIn = (id: string) => {
    const r = resolved.find((x) => x.role === id);
    return r?.selected ? r.skipped.length : -1;
  };
  return (
    <div className="st-table-scroll">
      <table className="sh-table st-roles" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{t('agents.role')}</th>
            <th scope="col">{t('agentSettings.table.chain')}</th>
            <th scope="col">{t('agentSettings.table.onErrorTitle')}</th>
            <th scope="col">{t('agentSettings.table.source')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('agentSettings.table.edit')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row key={r.id} row={r} used={usedIn(r.id)} editing={editing === r.id} onEdit={onEdit} {...status} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
