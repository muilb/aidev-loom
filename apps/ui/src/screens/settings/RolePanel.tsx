// Khung sửa một vai trò ở Settings › Agent (F12 R6; T-12-53), mở bằng nút "Sửa" của bảng vai trò: hai ô chọn, chuỗi agent, "Điền lại
// mặc định" (chỉ điền vào các dòng, Lưu mới gửi `null`; AC-12-40), "Hoàn tác", "Lưu". Vai trò tuỳ chỉnh có nút về chuỗi của vai trò gốc.
import type { ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveBar } from '../../components/SaveBar.tsx';
import { ChainBody, useChainEditor, type ChainSource } from './RoleChainEditor.tsx';

export interface RolePanelProps extends ChainSource {
  panelRef: Ref<HTMLDivElement>;
  /** Tên đầy đủ, đặt tên cho khung; `title` là tên ngắn ở tiêu đề. */
  name: string;
  title: string;
  /** Nhãn nguồn của chuỗi ("Đã sửa", "Mặc định", …). */
  sourceLabel: string;
  text: { hint: string; list: string };
  /** `refill`: điền chuỗi mặc định vào các dòng. `reset`: bỏ chuỗi riêng, gửi ngay. Chỉ hiện khi vai trò đã sửa. */
  back: { kind: 'refill' | 'reset'; label: string };
  saving: boolean;
  /** Kết quả lưu gần nhất; vắng thì hàng lưu hiện số thay đổi. */
  status: ReactNode;
  children?: ReactNode;
  onClose(): void;
}

export function RolePanel({ panelRef, name, title, sourceLabel, text, back, saving, status, children, onClose, ...source }: RolePanelProps) {
  const { t } = useTranslation('f12');
  const { chain, defaultChain } = source;
  const { rows, dirty, edit, refill, undo, save, reset, list, canAdd, add, valid, untouched, fromButton } = useChainEditor(source);
  return (
    <div ref={panelRef} role="group" tabIndex={-1} className="st-group st-panel" aria-label={name}>
      <div className="st-head">
        <div className="st-panel-tools">
          <h3>{t('agentSettings.panel.title', { role: title })}</h3>
          <span className="sh-badge">{sourceLabel}</span>
        </div>
        <button type="button" className="sh-btn" onClick={onClose}>
          {t('agentSettings.panel.close')}
        </button>
      </div>
      {children}
      <h4>
        {t('agentSettings.table.chain')} <span className="st-hint">{t('agentSettings.panel.chainHint')}</span>
      </h4>
      <ChainBody source={source} text={text} label={name} rows={rows} untouched={untouched} list={list} edit={edit} />
      <div className="st-panel-tools">
        <button type="button" className="sh-btn" disabled={!canAdd} onClick={add}>
          {t('agentSettings.addRow')}
        </button>
        {chain !== null && back.kind === 'refill' && (
          <>
            <button type="button" className="sh-btn" disabled={saving} onClick={() => refill(defaultChain)}>
              {back.label}
            </button>
            <span className="st-hint">{t('agentSettings.panel.afterSave')}</span>
          </>
        )}
        {chain !== null && back.kind === 'reset' && (
          <button type="button" className="sh-btn" disabled={saving} onClick={fromButton(reset)}>
            {back.label}
          </button>
        )}
      </div>
      <SaveBar changes={Number(dirty)} saving={saving} valid={valid} onUndo={undo} onSave={save}>
        {status}
      </SaveBar>
    </div>
  );
}
