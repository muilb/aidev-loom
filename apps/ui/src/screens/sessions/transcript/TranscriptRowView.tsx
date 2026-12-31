// Một dòng transcript (F03 R4): tin nhắn người dùng, mở lượt agent, text markdown, tool call thu gọn / bung,
// tool bị chặn (màu cảnh báo + quy tắc, AC-03-07), lượt đã dừng, lỗi agent, chữ dở bị ngắt (R4c). Trạng thái tool có chữ cho trình đọc màn hình (NFR-09).
import { cachePercent } from '@aidev/contracts';
import { memo, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { UnscopedBadge } from '../../../components/UnscopedBadge.tsx';
import { groupDigits } from '../../../components/count-format.ts';
import { tKey } from '../../../i18n/keys.ts';
import { useShell } from '../../../shell/context.tsx';
import { openFrom } from '../../../shell/open-from.ts';
import { formatToolInput, type ToolRow, type ToolStatus, type TranscriptRow } from './model.ts';
import { PartialRow } from './PartialRow.tsx';
import { SafeMarkdown } from './SafeMarkdown.tsx';
import { UserRow } from './UserRow.tsx';

const STATUS_MARK: Record<ToolStatus, string> = { pending: '…', ok: '✓', failed: '✗', blocked: '⛔' };
const STATUS_LABEL: Record<ToolStatus, string> = {
  pending: tKey('f03:transcript.tool.status.pending'),
  ok: tKey('f03:transcript.tool.status.ok'),
  failed: tKey('f03:transcript.tool.status.failed'),
  blocked: tKey('f03:transcript.tool.status.blocked'),
};

/** Provider chưa đăng nhập (AC-06-21): Settings › Agent có cách đăng nhập; app không tự chạy lệnh đăng nhập. */
function AuthError({ provider }: { provider: string }) {
  const { t } = useTranslation('f03');
  const shell = useShell();
  return (
    <div>
      <span className="tr-error">{t('transcript.auth.text', { provider })}</span>{' '}
      <button type="button" className="sh-btn" onClick={() => openFrom(shell, 'settings', 'agent', { kind: 'provider', id: provider })}>
        {t('transcript.auth.open', { provider })}
      </button>
    </div>
  );
}

function ToolCall({ row }: { row: ToolRow }) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const detailId = useId();
  return (
    <div className={`tr-tool tr-tool-${row.status}`}>
      <button type="button" className="tr-tool-line" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> <span className="tr-tool-name">{row.name || t('transcript.tool.unknown')}</span>{' '}
        <span className="tr-tool-target">{row.target}</span> <span aria-hidden="true">{STATUS_MARK[row.status]}</span>
        <span className="visually-hidden">{t(STATUS_LABEL[row.status])}</span>
      </button>
      {row.blocked && (
        <p className="tr-tool-blocked" role="note">
          {t('transcript.tool.blockedBy', { rule: row.blocked.rule })} — {row.blocked.reason}
        </p>
      )}
      {open && (
        <div id={detailId} className="tr-tool-detail">
          <p className="tr-label">{t('transcript.tool.input')}</p>
          <pre tabIndex={0} role="group" aria-label={t('transcript.tool.input')}>
            {formatToolInput(row.input)}
          </pre>
          {row.resultSummary !== null && (
            <>
              <p className="tr-label">{t('transcript.tool.result')}</p>
              <pre tabIndex={0} role="group" aria-label={t('transcript.tool.result')}>
                {row.resultSummary}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** `extra`: phần gắn dưới dòng mở lượt (dòng Memory của tab Hội thoại, F03 R14); khung chat không dùng. */
export const TranscriptRowView = memo(function TranscriptRowView({ row, extra }: { row: TranscriptRow; extra?: ReactNode }) {
  const { t, i18n } = useTranslation('f03');
  const tokens = (n: number) => groupDigits(String(n), i18n.language);
  switch (row.kind) {
    case 'user':
      return <UserRow text={row.text} attachments={row.attachments} />;
    case 'turn': {
      const percent = row.usage ? cachePercent(row.usage) : null;
      return (
        <>
          <p className="tr-turn">
            {t('transcript.turn', { provider: row.agent.provider, model: row.agent.model, turn: row.turn })}
            {percent !== null && ` · ${t('transcript.cached', { percent })}`}
            {row.unscoped && <UnscopedBadge />}
          </p>
          {extra}
        </>
      );
    }
    case 'text':
      return <SafeMarkdown text={row.text} hideFences={row.hideFences} />;
    case 'block':
      return row.view;
    case 'tool':
      return <ToolCall row={row} />;
    case 'compacted':
      return <p className="tr-note">{row.to === undefined ? t('transcript.compacted') : t('transcript.compactedTo', { from: tokens(row.from), to: tokens(row.to) })}</p>;
    case 'stopped':
      return <p className="tr-note">{t('transcript.stopped')}</p>;
    case 'error':
      if (row.code === 'auth' && row.provider !== undefined) return <AuthError provider={row.provider} />;
      return (
        <p className="tr-error">
          {t('transcript.error', { code: row.code })}
        </p>
      );
    case 'interrupted':
      return <PartialRow text={row.text} interrupted />;
  }
});
