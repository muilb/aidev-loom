// Chuỗi agent của một vai trò (F12 R6): danh sách ưu tiên provider + model + effort; thêm, xoá, đổi thứ tự;
// chỉ liệt kê cặp thoả năng lực vai trò (AC-12-10); model nhập tay được + "Kiểm tra model" (AC-12-33).
// Nhãn "mặc định" (hiện chuỗi `agentDefaults`) / "đã sửa" + "Về mặc định" (AC-12-40).
import { EffortSchema, type AgentRef, type AgentRole, type ProviderStatus } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { eligibleModels, eligibleProviders, move, rowStatus } from './agent-model.ts';
import { useProviderText } from './ProviderList.tsx';
import { TestModelButton } from './TestModelButton.tsx';

export interface RoleChainEditorProps {
  role: AgentRole;
  /** Chuỗi đã sửa; null = vai trò đang dùng mặc định built-in (`agentRoleSources` = `default`, 01 §3.3). */
  chain: readonly AgentRef[] | null;
  /** Chuỗi mặc định của vai trò (`agentDefaults`, chỉ đọc). */
  defaultChain: readonly AgentRef[];
  providers: readonly ProviderStatus[];
  saving: boolean;
  onSave(chain: AgentRef[] | null): void;
}

function Row({ role, index, row, count, providers, onChange, onMove, onRemove }: { role: AgentRole; index: number; row: AgentRef; count: number; providers: readonly ProviderStatus[]; onChange(r: AgentRef): void; onMove(to: number): void; onRemove(): void }) {
  const { t } = useTranslation('f12');
  const text = useProviderText();
  const id = useId();
  const eligible = eligibleProviders(role, providers);
  const models = eligibleModels(role, providers.find((p) => p.manifest.id === row.provider));
  const status = rowStatus(row, providers);
  const n = index + 1;
  return (
    <li className="st-chain-row">
      <select aria-label={t('agentSettings.provider', { n })} value={row.provider} onChange={(e) => onChange({ ...row, provider: e.target.value })}>
        {eligible.map((p) => (
          <option key={p.manifest.id} value={p.manifest.id}>
            {text(p.manifest.displayName, p.manifest.id)}
          </option>
        ))}
      </select>
      <input aria-label={t('agentSettings.model', { n })} list={`${id}-models`} value={row.model} onChange={(e) => onChange({ ...row, model: e.target.value })} />
      <datalist id={`${id}-models`}>
        {models.map((m) => (
          <option key={m.id} value={m.id} label={m.alias} />
        ))}
      </datalist>
      <select aria-label={t('agentSettings.effort', { n })} value={row.effort ?? ''} onChange={(e) => onChange({ provider: row.provider, model: row.model, ...(e.target.value ? { effort: EffortSchema.parse(e.target.value) } : {}) })}>
        <option value="">{t('agentSettings.effortDefault')}</option>
        {EffortSchema.options.map((e) => (
          <option key={e} value={e}>
            {t(`agentSettings.effortValue.${e}`)}
          </option>
        ))}
      </select>
      <span className={status === 'ok' ? 'st-ok' : 'st-error'}>{t(`agentSettings.status.${status}`)}</span>
      <button type="button" aria-label={t('agentSettings.moveUp', { n })} disabled={index === 0} onClick={() => onMove(index - 1)}>
        {t('agentSettings.up')}
      </button>
      <button type="button" aria-label={t('agentSettings.moveDown', { n })} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
        {t('agentSettings.down')}
      </button>
      <button type="button" aria-label={t('agentSettings.removeRow', { n })} onClick={onRemove}>
        {t('agentSettings.remove')}
      </button>
      <TestModelButton provider={row.provider} model={row.model} />
    </li>
  );
}

function DefaultChain({ chain }: { chain: readonly AgentRef[] }) {
  const { t } = useTranslation('f12');
  return (
    <>
      <p className="st-hint">{t('agentSettings.usingDefault')}</p>
      <ol className="st-chain" aria-label={t('agentSettings.defaultChain')}>
        {chain.map((r, i) => (
          <li key={i}>
            <code>
              {r.provider} / {r.model}
            </code>
          </li>
        ))}
      </ol>
    </>
  );
}

export function RoleChainEditor({ role, chain, defaultChain, providers, saving, onSave }: RoleChainEditorProps) {
  const { t } = useTranslation('f12');
  const [rows, setRows] = useState<AgentRef[]>(() => [...(chain ?? [])]);
  const first = eligibleProviders(role, providers)[0];
  const add = () => first && setRows([...rows, { provider: first.manifest.id, model: eligibleModels(role, first)[0]?.id ?? '' }]);
  const valid = rows.length > 0 && rows.every((r) => r.provider !== '' && r.model.trim() !== '');
  return (
    <fieldset className="st-group">
      <legend>{t(`agentSettings.role.${role}`)}</legend>
      <p>
        <span className={chain === null ? 'st-ok' : 'st-warn'}>{t(chain === null ? 'agentSettings.source.default' : 'agentSettings.source.custom')}</span>
      </p>
      {chain === null && rows.length === 0 && <DefaultChain chain={defaultChain} />}
      <ol className="st-chain">
        {rows.map((r, i) => (
          <Row
            key={i}
            role={role}
            index={i}
            row={r}
            count={rows.length}
            providers={providers}
            onChange={(nr) => setRows(rows.map((x, j) => (j === i ? nr : x)))}
            onMove={(to) => setRows(move(rows, i, to))}
            onRemove={() => setRows(rows.filter((_, j) => j !== i))}
          />
        ))}
      </ol>
      {rows.length === 0 && chain !== null && <p className="st-error">{t('agentSettings.emptyChain')}</p>}
      <div className="st-actions">
        <button type="button" disabled={!first} onClick={add}>
          {t('agentSettings.addRow')}
        </button>
        <button type="button" className="st-primary" disabled={saving || !valid} onClick={() => onSave(rows.map((r) => ({ ...r, model: r.model.trim() })))}>
          {t('agentSettings.save')}
        </button>
        {chain !== null && (
          <button type="button" disabled={saving} onClick={() => (setRows([]), onSave(null))}>
            {t('agentSettings.useDefault')}
          </button>
        )}
      </div>
    </fieldset>
  );
}
