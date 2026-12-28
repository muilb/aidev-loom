// Chuỗi agent của một vai trò (F12 R6): danh sách ưu tiên provider + model + effort; thêm, xoá, đổi thứ tự;
// chỉ liệt kê cặp thoả năng lực vai trò (AC-12-10); model nhập tay được + "Kiểm tra model" (AC-12-33).
// Nhãn "mặc định" (hiện chuỗi `agentDefaults`) / "đã sửa" + "Về mặc định" (AC-12-40).
// Dùng chung với Projects › tab Agent (ghi đè theo project, R6b; T-12-29): nơi đó truyền `title`, `text` và `allowed`.
// Cảnh báo ngay khi chuỗi đang thấy rỗng hoặc không mục nào dùng được (AC-12-19, phía Settings; T-12-34).
import type { AgentRef, AgentRole, ProviderStatus } from '@aidev/contracts';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraft } from '../../shell/drafts.ts';
import { rowStatus, type ReadScope } from './agent-model.ts';
import { ChainRows, ChainWarning, firstRow, StatusBadge, type StatusSource } from './ChainRows.tsx';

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
  /** Phạm vi đọc đang áp, để hiện "bị chặn bởi `readScope`" (R6); vắng = không xét. */
  readScope?: ReadScope | undefined;
  /** Nội dung thêm dưới nhãn nguồn: chú thích "project X đang ghi đè", tuỳ chọn của reviewer (R6b). */
  children?: ReactNode;
  /** Chuỗi đã sửa; null = vai trò đang dùng mặc định built-in (`agentRoleSources` = `default`, 01 §3.3). */
  chain: readonly AgentRef[] | null;
  /** Chuỗi mặc định của vai trò (`agentDefaults`, chỉ đọc). */
  defaultChain: readonly AgentRef[];
  providers: readonly ProviderStatus[];
  saving: boolean;
  /** Khoá của các dòng đang sửa trong kho bản nháp (`drafts.ts`, R25). */
  draftKey: string;
  /** Lưu xong thì promise xong và bản nháp được bỏ; lỗi thì từ chối (nơi dùng tự hiện lỗi), các dòng đang sửa còn nguyên. */
  onSave(chain: AgentRef[] | null): Promise<unknown>;
  /** Người dùng vừa sửa nháp (để bỏ thông báo lưu cũ). */
  onEdit?(): void;
}

/** Chuỗi đang dùng khi chưa sửa, mỗi mục kèm trạng thái (R6; AC-12-18: Codex chưa đăng nhập trong chuỗi reviewer mặc định). */
function DefaultChain({ chain, text, providers, allowed, readScope }: { chain: readonly AgentRef[]; text: ChainText } & StatusSource) {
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

/** Các dòng đang sửa. Lưu xong (kể cả lưu `null`) → bỏ nháp; lưu lỗi → giữ nguyên các dòng. */
function useRows({ draftKey, chain, onEdit, onSave }: Pick<RoleChainEditorProps, 'draftKey' | 'chain' | 'onEdit' | 'onSave'>) {
  const draft = useDraft<readonly AgentRef[]>(draftKey, chain ?? []);
  const rows = draft.value;
  const edit = (next: readonly AgentRef[]) => {
    onEdit?.();
    draft.set(next);
  };
  const save = (next: AgentRef[] | null) => void onSave(next).then(() => draft.saved(rows), () => undefined);
  return { rows, edit, save };
}

export function RoleChainEditor({ role, title, text: given, chain, defaultChain, providers, allowed, readScope, children, saving, draftKey, onSave, onEdit }: RoleChainEditorProps) {
  const { t } = useTranslation('f12');
  const settingsText = useSettingsText();
  const text = given ?? settingsText;
  const name = title ?? t(`agentSettings.role.${role}`);
  const { rows, edit, save } = useRows({ draftKey, chain, onEdit, onSave });
  const list = useRef<HTMLOListElement>(null);
  const first = firstRow(role, providers, allowed);
  const add = () => first && edit([...rows, first]);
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
      {children}
      {untouched && <DefaultChain chain={defaultChain} text={text} providers={providers} allowed={allowed} readScope={readScope} />}
      <ChainRows role={role} rows={rows} label={t('agentSettings.chainOf', { role: name })} listRef={list} providers={providers} allowed={allowed} readScope={readScope} onRows={edit} />
      <ChainWarning rows={untouched ? defaultChain : rows} providers={providers} allowed={allowed} readScope={readScope} />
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
            <button type="button" className="st-primary" disabled={saving || !valid} onClick={() => save(rows.map((r) => ({ ...r, model: r.model.trim() })))}>
              {t('agentSettings.save')}
            </button>
          </>
        )}
        {chain !== null && (
          <button type="button" disabled={saving} onClick={fromButton(() => save(null))}>
            {text.reset}
          </button>
        )}
      </div>
    </fieldset>
  );
}
