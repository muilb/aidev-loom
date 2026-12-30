// Các dòng của một chuỗi agent (F12 R6): provider / model / effort + trạng thái, đổi thứ tự, xoá; cảnh báo ngay khi chuỗi rỗng /
// toàn mục không dùng được (AC-12-19). Dùng chung cho `RoleChainEditor` và hộp "Thêm vai trò" (R6c; T-12-35): cùng lọc năng
// lực theo vai trò gốc (AC-12-10, AC-12-20: base `implementer` không có Codex).
import { EffortSchema, type AgentRef, type AgentRole, type ProviderStatus } from '@aidev/contracts';
import { useId, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { chainProblem, eligibleModels, eligibleProviders, move, rowStatus, type ReadScope, type RowStatus } from './agent-model.ts';
import { useProviderText } from './ProviderList.tsx';
import { TestModelButton } from './TestModelButton.tsx';

/** Bị chặn bởi phạm vi đọc là cài đặt đang có hiệu lực, không phải lỗi → màu cảnh báo (R6). */
const WARN_STATUSES: ReadonlySet<RowStatus> = new Set(['auth_unknown', 'read_scope']);

export function StatusBadge({ status }: { status: RowStatus }) {
  const { t } = useTranslation('f12');
  return <span className={status === 'ok' ? 'st-ok' : WARN_STATUSES.has(status) ? 'st-warn' : 'st-error'}>{t(`agentSettings.status.${status}`)}</span>;
}

function Row({ role, index, row, count, providers, allowed, readScope, onChange, onMove, onRemove }: { role: AgentRole; index: number; row: AgentRef; count: number; providers: readonly ProviderStatus[]; allowed: readonly string[] | undefined; readScope: ReadScope | undefined; onChange(r: AgentRef): void; onMove(to: number): void; onRemove(): void }) {
  const { t } = useTranslation('f12');
  const text = useProviderText();
  const id = useId();
  const eligible = eligibleProviders(role, providers, allowed);
  const provider = providers.find((p) => p.manifest.id === row.provider);
  const models = eligibleModels(role, provider);
  const status = rowStatus(row, providers, allowed, readScope);
  const n = index + 1;
  return (
    <li className="st-chain-row">
      <select className="sh-input" aria-label={t('agentSettings.provider', { n })} value={row.provider} onChange={(e) => onChange({ ...row, provider: e.target.value })}>
        {/* Provider đã lưu mà nay không chọn được: hiện đúng tên, không để ô chọn hiện nhầm provider đầu danh sách. */}
        {!eligible.some((p) => p.manifest.id === row.provider) && <option value={row.provider}>{row.provider}</option>}
        {eligible.map((p) => (
          <option key={p.manifest.id} value={p.manifest.id}>
            {text(p.manifest.displayName, p.manifest.id)}
          </option>
        ))}
      </select>
      <input className="sh-input" aria-label={t('agentSettings.model', { n })} list={`${id}-models`} value={row.model} onChange={(e) => onChange({ ...row, model: e.target.value })} />
      <datalist id={`${id}-models`}>
        {models.map((m) => (
          <option key={m.id} value={m.id} label={m.alias} />
        ))}
      </datalist>
      <select className="sh-input" aria-label={t('agentSettings.effort', { n })} value={row.effort ?? ''} onChange={(e) => onChange({ provider: row.provider, model: row.model, ...(e.target.value ? { effort: EffortSchema.parse(e.target.value) } : {}) })}>
        <option value="">{t('agentSettings.effortDefault')}</option>
        {EffortSchema.options.map((e) => (
          <option key={e} value={e}>
            {t(`agentSettings.effortValue.${e}`)}
          </option>
        ))}
      </select>
      <StatusBadge status={status} />
      {provider?.modelsPending && <span className="st-hint">{t(models.length ? 'agentSettings.modelsRereading' : 'agentSettings.modelsReading')}</span>}
      <button type="button" className="sh-btn" aria-label={t('agentSettings.moveUp', { n })} disabled={index === 0} onClick={() => onMove(index - 1)}>
        {t('agentSettings.up')}
      </button>
      <button type="button" className="sh-btn" aria-label={t('agentSettings.moveDown', { n })} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
        {t('agentSettings.down')}
      </button>
      <button type="button" className="sh-btn" aria-label={t('agentSettings.removeRow', { n })} onClick={onRemove}>
        {t('agentSettings.remove')}
      </button>
      <TestModelButton provider={row.provider} model={row.model} />
    </li>
  );
}

export interface StatusSource {
  providers: readonly ProviderStatus[];
  allowed: readonly string[] | undefined;
  readScope: ReadScope | undefined;
}

/** Chuỗi đang thấy (đang sửa, hoặc chuỗi đang dùng khi chưa sửa) rỗng hoặc toàn mục không dùng được → cảnh báo ngay. */
export function ChainWarning({ rows, providers, allowed, readScope }: { rows: readonly AgentRef[] } & StatusSource) {
  const { t } = useTranslation('f12');
  const problem = chainProblem(rows, providers, allowed, readScope);
  if (problem === null) return null;
  return (
    <p className="st-error" role="alert">
      {t(problem === 'empty' ? 'agentSettings.emptyChain' : 'agentSettings.unusableChain')}
    </p>
  );
}

/** Danh sách dòng đang sửa; `role` là vai trò gốc quyết định năng lực được chọn. */
export function ChainRows({ role, rows, label, listRef, providers, allowed, readScope, onRows }: { role: AgentRole; rows: readonly AgentRef[]; label: string; listRef?: Ref<HTMLOListElement> | undefined; onRows(next: readonly AgentRef[]): void } & StatusSource) {
  return (
    <ol className="st-chain" ref={listRef} tabIndex={-1} aria-label={label}>
      {rows.map((r, i) => (
        <Row
          key={i}
          role={role}
          index={i}
          row={r}
          count={rows.length}
          providers={providers}
          allowed={allowed}
          readScope={readScope}
          onChange={(nr) => onRows(rows.map((x, j) => (j === i ? nr : x)))}
          onMove={(to) => onRows(move(rows, i, to))}
          onRemove={() => onRows(rows.filter((_, j) => j !== i))}
        />
      ))}
    </ol>
  );
}

/** Dòng mới: provider đầu tiên thoả năng lực vai trò và model đầu của nó; không có provider nào → `null`. */
export function firstRow(role: AgentRole, providers: readonly ProviderStatus[], allowed?: readonly string[]): AgentRef | null {
  const first = eligibleProviders(role, providers, allowed)[0];
  return first ? { provider: first.manifest.id, model: eligibleModels(role, first)[0]?.id ?? '' } : null;
}
