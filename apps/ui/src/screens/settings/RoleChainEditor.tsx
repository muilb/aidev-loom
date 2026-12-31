// Sửa chuỗi agent của một vai trò (F12 R6): thêm, xoá, đổi thứ tự, chọn provider / model / effort. Phần chung (`useChainEditor`,
// `ChainBody`) dùng ở khung sửa của Settings › Agent (`RolePanel`); `RoleChainEditor` là khung của Projects › tab Agent (ghi đè theo
// project, R6b; T-12-29). Chỉ liệt kê provider / model thoả năng lực vai trò (AC-12-10); chuỗi rỗng hoặc không dùng được → AC-12-19.
import type { AgentRef, AgentRole } from '@aidev/contracts';
import { useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraft } from '../../shell/drafts.ts';
import { rowStatus } from './agent-model.ts';
import { ChainRows, ChainWarning, firstRow, StatusBadge, type StatusSource } from './ChainRows.tsx';

export interface ChainSource extends StatusSource {
  /** Vai trò gốc quyết định năng lực được chọn. */
  role: AgentRole;
  /** Chuỗi đã sửa; null = đang dùng `defaultChain`. */
  chain: readonly AgentRef[] | null;
  defaultChain: readonly AgentRef[];
  /** Khoá của các dòng đang sửa trong kho bản nháp (`drafts.ts`, R25). */
  draftKey: string;
  /** Lưu xong thì promise xong và bản nháp được bỏ; lỗi thì từ chối (nơi dùng tự hiện lỗi), các dòng đang sửa còn nguyên. */
  onSave(chain: AgentRef[] | null): Promise<unknown>;
  /** Người dùng vừa sửa nháp (để bỏ thông báo lưu cũ). */
  onEdit?(): void;
}

/** Chuỗi đang dùng khi chưa sửa, mỗi mục kèm trạng thái (R6; AC-12-18: Codex chưa đăng nhập trong chuỗi reviewer mặc định). */
function DefaultChain({ chain, text, providers, allowed, readScope }: { chain: readonly AgentRef[]; text: { hint: string; list: string } } & StatusSource) {
  return (
    <>
      <p className="st-hint">{text.hint}</p>
      <ol className="st-chain" aria-label={text.list}>
        {chain.map((r, i) => (
          <li key={i}>
            <code>
              {r.provider} / {r.model}
            </code>{' '}
            <StatusBadge status={rowStatus(r, providers, allowed, readScope)} />
          </li>
        ))}
      </ol>
    </>
  );
}

interface ChainDraft {
  rows: readonly AgentRef[];
  /** Vừa điền lại mặc định, chưa sửa thêm → Lưu xoá phần đã sửa của vai trò (`null`). */
  refilled?: boolean;
}

/** Các dòng đang sửa. Lưu xong (kể cả lưu `null`) → bỏ nháp; lưu lỗi → giữ nguyên các dòng. */
function useRows({ draftKey, chain, onEdit, onSave }: Pick<ChainSource, 'draftKey' | 'chain' | 'onEdit' | 'onSave'>) {
  const draft = useDraft<ChainDraft>(draftKey, { rows: chain ?? [] });
  const { rows, refilled = false } = draft.value;
  const change = (next: ChainDraft) => {
    onEdit?.();
    draft.set(next);
  };
  const send = (next: AgentRef[] | null) => void onSave(next).then(() => draft.saved(draft.value), () => undefined);
  return {
    rows,
    dirty: draft.dirty,
    /** Sửa tiếp sau khi điền lại mặc định là một lần sửa thường. */
    edit: (next: readonly AgentRef[]) => change({ rows: next }),
    refill: (defaults: readonly AgentRef[]) => change({ rows: defaults, refilled: true }),
    undo: () => change({ rows: chain ?? [] }),
    save: () => send(refilled ? null : rows.map((r) => ({ ...r, model: r.model.trim() }))),
    reset: () => send(null),
  };
}

/** Trạng thái và thao tác của một khung sửa chuỗi. */
export function useChainEditor(source: ChainSource) {
  const { role, chain, providers, allowed } = source;
  const rows = useRows(source);
  const list = useRef<HTMLOListElement>(null);
  const first = firstRow(role, providers, allowed);
  return {
    ...rows,
    list,
    canAdd: first !== null,
    add: () => first && rows.edit([...rows.rows, first]),
    valid: rows.rows.length > 0 && rows.rows.every((r) => r.provider !== '' && r.model.trim() !== ''),
    untouched: chain === null && rows.rows.length === 0,
    /** Nút vừa bấm biến mất hoặc tắt sau thao tác: giữ focus trong khung của vai trò (NFR-09). */
    fromButton: (act: () => void) => () => {
      list.current?.focus();
      act();
    },
  };
}

/** Chuỗi đang dùng (khi chưa sửa), các dòng đang sửa và cảnh báo của chuỗi đang thấy. */
export function ChainBody({ source, text, label, rows, untouched, list, edit }: { source: ChainSource; text: { hint: string; list: string }; label: string; rows: readonly AgentRef[]; untouched: boolean; list: RefObject<HTMLOListElement | null>; edit(next: readonly AgentRef[]): void }) {
  const { t } = useTranslation('f12');
  const { role, defaultChain, providers, allowed, readScope } = source;
  const status = { providers, allowed, readScope };
  return (
    <>
      {untouched && <DefaultChain chain={defaultChain} text={text} {...status} />}
      <ChainRows role={role} rows={rows} label={t('agentSettings.chainOf', { role: label })} listRef={list} {...status} onRows={edit} />
      <ChainWarning rows={untouched ? defaultChain : rows} {...status} />
    </>
  );
}

/** Câu chữ của nơi dùng. */
export interface ChainText {
  /** Nhãn khi chưa sửa / đã sửa. */
  none: string;
  set: string;
  /** Giải thích và tên của chuỗi đang dùng khi chưa sửa. */
  hint: string;
  list: string;
  /** Nút bỏ phần đã sửa, gửi ngay. */
  reset: string;
  /** Chưa sửa thì hiện nút này: chép chuỗi đang dùng vào các dòng để sửa. */
  start: string;
}

export interface RoleChainEditorProps extends ChainSource {
  role: AgentRole;
  title?: string;
  text: ChainText;
  /** Nội dung thêm dưới nhãn nguồn. */
  children?: ReactNode;
  saving: boolean;
}

export function RoleChainEditor({ title, text, children, saving, ...source }: RoleChainEditorProps) {
  const { t } = useTranslation('f12');
  const { chain, defaultChain } = source;
  const name = title ?? t(`agentSettings.role.${source.role}`);
  const { rows, edit, save, reset, list, canAdd, add, valid, untouched, fromButton } = useChainEditor(source);
  return (
    <fieldset className="st-group">
      <legend>{name}</legend>
      <p>
        <span className={chain === null ? 'st-ok' : 'st-warn'}>{chain === null ? text.none : text.set}</span>
      </p>
      {children}
      <ChainBody source={source} text={text} label={name} rows={rows} untouched={untouched} list={list} edit={edit} />
      <div className="st-actions">
        {untouched && defaultChain.length > 0 ? (
          <button type="button" className="sh-btn" onClick={fromButton(() => edit(defaultChain))}>
            {text.start}
          </button>
        ) : (
          <>
            <button type="button" className="sh-btn" disabled={!canAdd} onClick={add}>
              {t('agentSettings.addRow')}
            </button>
            {chain === null && (
              <button type="button" className="sh-btn" disabled={saving} onClick={fromButton(() => edit([]))}>
                {t('agentSettings.cancel')}
              </button>
            )}
            <button type="button" className="sh-btn sh-btn-primary" disabled={saving || !valid} onClick={save}>
              {t('agentSettings.save')}
            </button>
          </>
        )}
        {chain !== null && (
          <button type="button" className="sh-btn" disabled={saving} onClick={fromButton(reset)}>
            {text.reset}
          </button>
        )}
      </div>
    </fieldset>
  );
}
