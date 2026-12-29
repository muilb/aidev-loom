// Settings › Bảo mật › "Xuất gói chẩn đoán" (F12 R12, 01 §11; T-12-09): chọn thư mục (`window.aidev.dialog.pickFolder()`),
// ô "Kèm transcript" (mặc định tắt; bật → hộp xác nhận) → `diagnostics.export({targetDir, includeTranscripts})`; xong hiện
// đường dẫn file và dung lượng. Không có bridge desktop (dev trong trình duyệt) → ô nhập đường dẫn.
import { useMutation } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

type Picker = () => Promise<string | null>;

function defaultPicker(): Picker | undefined {
  const dialog = (window as { aidev?: { dialog?: { pickFolder: Picker } } }).aidev?.dialog;
  return dialog ? () => dialog.pickFolder() : undefined;
}

/** Dung lượng dễ đọc theo ngôn ngữ giao diện (KB / MB). */
export function formatBytes(bytes: number, locale: string): string {
  const [value, unit] = bytes >= 1024 * 1024 ? [bytes / (1024 * 1024), 'megabyte'] : [bytes / 1024, 'kilobyte'];
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 1 }).format(value);
}

/** Ô "Kèm transcript": bật phải qua hộp xác nhận (transcript có thể chứa mã nguồn / dữ liệu nhạy cảm); tắt thì tắt ngay. */
function TranscriptToggle({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <p>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => (e.target.checked ? setAsking(true) : onChange(false))} />{' '}
        <label htmlFor={id}>{t('security.diagnostics.transcripts')}</label>
      </p>
      <AlertDialog.Root open={asking} onOpenChange={setAsking}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="st-overlay" />
          <AlertDialog.Content className="st-dialog">
            <AlertDialog.Title>{t('security.diagnostics.confirm.title')}</AlertDialog.Title>
            <AlertDialog.Description>{t('security.diagnostics.confirm.body')}</AlertDialog.Description>
            <div className="st-actions">
              <AlertDialog.Cancel asChild>
                <button type="button">{t('security.auditKey.cancel')}</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button type="button" className="st-primary" onClick={() => onChange(true)}>
                  {t('security.diagnostics.confirm.yes')}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}

function ExportResult({ op }: { op: ReturnType<typeof useExport> }) {
  const { t, i18n } = useTranslation('f12');
  const locale = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  if (op.isError) {
    const code = toApiError(op.error).code;
    return (
      <p className="st-error" role="alert">
        {code === 'invalid_input' ? t('security.diagnostics.notWritable') : t('security.diagnostics.error', { code })}
      </p>
    );
  }
  if (!op.data) return null;
  return (
    <p role="status">
      {t('security.diagnostics.done', { size: formatBytes(op.data.bytes, locale) })} <code>{op.data.path}</code>
    </p>
  );
}

function useExport() {
  const engine = useEngine();
  return useMutation({ mutationFn: (input: { targetDir: string; includeTranscripts: boolean }) => engine.call('diagnostics.export', input) });
}

export function DiagnosticsSection({ pickFolder = defaultPicker() }: { pickFolder?: Picker | undefined }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const op = useExport();
  const [transcripts, setTranscripts] = useState(false);
  const [typed, setTyped] = useState('');
  async function run() {
    const targetDir = pickFolder ? await pickFolder() : typed.trim();
    if (!targetDir) return; // huỷ hộp thoại / ô trống → không gọi engine
    op.mutate({ targetDir, includeTranscripts: transcripts });
  }
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('security.diagnostics.title')}</h3>
      <p className="st-hint">{t('security.diagnostics.hint')}</p>
      <TranscriptToggle checked={transcripts} onChange={setTranscripts} />
      {!pickFolder && (
        <p>
          <label htmlFor={`${id}-dir`}>{t('security.diagnostics.dirLabel')}</label>{' '}
          <input className="sh-input" id={`${id}-dir`} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </p>
      )}
      <button type="button" className="sh-btn sh-btn-primary" disabled={op.isPending || (!pickFolder && !typed.trim())} onClick={() => void run()}>
        {t('security.diagnostics.action')}
      </button>
      <ExportResult op={op} />
    </section>
  );
}
