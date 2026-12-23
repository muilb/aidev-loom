// Chuỗi agent của một vai trò (F12 R6): danh sách ưu tiên provider + model + effort; thêm, xoá, đổi thứ tự;
// chỉ liệt kê cặp thoả năng lực vai trò (AC-12-10); model nhập tay được + "Kiểm tra model" (AC-12-33).
// Nhãn "mặc định" (hiện chuỗi `agentDefaults`) / "đã sửa" + "Về mặc định" (AC-12-40).
// Dùng chung với Projects › tab Agent (ghi đè theo project, R6b; T-12-29): nơi đó truyền `title`, `text` và `allowed`.
import { EffortSchema, type AgentRef, type AgentRole, type ProviderStatus } from '@aidev/contracts';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { eligibleModels, eligibleProviders, move, rowStatus } from './agent-model.ts';
import { useProviderText } from './ProviderList.tsx';
import { TestModelButton } from './TestModelButton.tsx';

/** Câu chữ của nơi dùng; vắng = Settings › Agent. */
export interface ChainText {
  /** Nhãn khi chưa sửa / đã sửa. */
  none: string;
  set: string;
  /** Giải thích và tên của chuỗi đang dùng khi chưa sửa. */
  hint: string;
  list: string;
  /** Nút bỏ phần đã sửa. */
  reset: string;
  /** Có → chưa sửa thì hiện nút này: chép chuỗi đang dùng vào các dòng để sửa, thay cho "Thêm dòng" từ chuỗi trống. */
  start?: string;
}

export interface RoleChainEditorProps {
  /** Vai trò gốc quyết định năng lực được chọn; vai trò tuỳ chỉnh truyền `base` và `title`. */
  role: AgentRole;
  title?: string;
  text?: ChainText;
  /** Provider nhóm cho dùng (`restrict.providers`); vắng = không ràng buộc. */
  allowed?: readonly string[] | undefined;
  /** Chuỗi đã sửa; null = vai trò đang dùng mặc định built-in (`agentRoleSources` = `default`, 01 §3.3). */
  chain: readonly AgentRef[] | null;
  /** Chuỗi mặc định của vai trò (`agentDefaults`, chỉ đọc). */
  defaultChain: readonly AgentRef[];
  providers: readonly ProviderStatus[];
  saving: boolean;
  onSave(chain: AgentRef[] | null): void;
  /** Người dùng vừa sửa nháp (để bỏ thông báo lưu cũ). */
  onEdit?(): void;
}

function Row({ role, index, row, count, providers, allowed, onChange, onMove, onRemove }: { role: AgentRole; index: number; row: AgentRef; count: number; providers: readonly ProviderStatus[]; allowed: readonly string[] | undefined; onChange(r: AgentRef): void; onMove(to: number): void; onRemove(): void }) {
  const { t } = useTranslation('f12');
  const text = useProviderText();
  const id = useId();
  const eligible = eligibleProviders(role, providers, allowed);
  const models = eligibleModels(role, providers.find((p) => p.manifest.id === row.provider));
  const status = rowStatus(row, providers, allowed);
  const n = index + 1;
  return (
    <li className="st-chain-row">
      <select aria-label={t('agentSettings.provider', { n })} value={row.provider} onChange={(e) => onChange({ ...row, provider: e.target.value })}>
        {/* Provider đã lưu mà nay không chọn được: hiện đúng tên, không để ô chọn hiện nhầm provider đầu danh sách. */}
        {!eligible.some((p) => p.manifest.id === row.provider) && <option value={row.provider}>{row.provider}</option>}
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

function DefaultChain({ chain, text }: { chain: readonly AgentRef[]; text: ChainText }) {
  return (
    <>
      <p className="st-hint">{text.hint}</p>
      <ol className="st-chain" aria-label={text.list}>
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

function useSettingsText(): ChainText {
  const { t } = useTranslation('f12');
  return {
    none: t('agentSettings.source.default'),
    set: t('agentSettings.source.custom'),
    hint: t('agentSettings.usingDefault'),
    list: t('agentSettings.defaultChain'),
    reset: t('agentSettings.useDefault'),
  };
}

/** Các dòng đang sửa. Phần đã sửa bị bỏ (lưu `null` xong) → bỏ nháp; lưu lỗi → giữ nguyên các dòng. */
function useRows(chain: readonly AgentRef[] | null, onEdit: (() => void) | undefined) {
  const [rows, setRows] = useState<AgentRef[]>(() => [...(chain ?? [])]);
  const [hadChain, setHadChain] = useState(chain !== null);
  if (hadChain !== (chain !== null)) {
    setHadChain(chain !== null);
    if (chain === null) setRows([]);
  }
  const edit = (next: readonly AgentRef[]) => {
    onEdit?.();
    setRows([...next]);
  };
  return [rows, edit] as const;
}

export function RoleChainEditor({ role, title, text: given, chain, defaultChain, providers, allowed, saving, onSave, onEdit }: RoleChainEditorProps) {
  const { t } = useTranslation('f12');
  const settingsText = useSettingsText();
  const text = given ?? settingsText;
  const name = title ?? t(`agentSettings.role.${role}`);
  const [rows, edit] = useRows(chain, onEdit);
  const list = useRef<HTMLOListElement>(null);
  const first = eligibleProviders(role, providers, allowed)[0];
  const add = () => first && edit([...rows, { provider: first.manifest.id, model: eligibleModels(role, first)[0]?.id ?? '' }]);
  const valid = rows.length > 0 && rows.every((r) => r.provider !== '' && r.model.trim() !== '');
  const untouched = chain === null && rows.length === 0;
  /** Nút vừa bấm biến mất sau thao tác: giữ focus trong khung của vai trò (NFR-09). */
  const fromButton = (act: () => void) => () => {
    list.current?.focus();
    act();
  };
  return (
    <fieldset className="st-group">
      <legend>{name}</legend>
      <p>
        <span className={chain === null ? 'st-ok' : 'st-warn'}>{chain === null ? text.none : text.set}</span>
      </p>
      {untouched && <DefaultChain chain={defaultChain} text={text} />}
      <ol className="st-chain" ref={list} tabIndex={-1} aria-label={t('agentSettings.chainOf', { role: name })}>
        {rows.map((r, i) => (
          <Row
            key={i}
            role={role}
            index={i}
            row={r}
            count={rows.length}
            providers={providers}
            allowed={allowed}
            onChange={(nr) => edit(rows.map((x, j) => (j === i ? nr : x)))}
            onMove={(to) => edit(move(rows, i, to))}
            onRemove={() => edit(rows.filter((_, j) => j !== i))}
          />
        ))}
      </ol>
      {rows.length === 0 && chain !== null && <p className="st-error">{t('agentSettings.emptyChain')}</p>}
      <div className="st-actions">
        {untouched && text.start !== undefined && defaultChain.length > 0 ? (
          <button type="button" onClick={fromButton(() => edit(defaultChain))}>
            {text.start}
          </button>
        ) : (
          <>
            <button type="button" disabled={!first} onClick={add}>
              {t('agentSettings.addRow')}
            </button>
            {chain === null && text.start !== undefined && (
              <button type="button" disabled={saving} onClick={fromButton(() => edit([]))}>
                {t('agentSettings.cancel')}
              </button>
            )}
            <button type="button" className="st-primary" disabled={saving || !valid} onClick={() => onSave(rows.map((r) => ({ ...r, model: r.model.trim() })))}>
              {t('agentSettings.save')}
            </button>
          </>
        )}
        {chain !== null && (
          <button type="button" disabled={saving} onClick={fromButton(() => onSave(null))}>
            {text.reset}
          </button>
        )}
      </div>
    </fieldset>
  );
}
