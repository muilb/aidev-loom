// "Xuất JSONL" (F13 R6, plan Q6, Q7; T-13-16): xuất mọi event khớp bộ lọc đang chọn ra file trong thư mục người dùng chọn
// (`window.aidev.dialog.pickFolder()`), tuỳ chọn kèm transcript phải qua hộp xác nhận. Không có bridge desktop (dev trong
// trình duyệt) → ô nhập đường dẫn, như "Gói chẩn đoán" của Settings.
import type { AuditFilter, ExportResult } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { isBusy, type JobRunner, type JobView } from './audit-jobs.ts';
import { exportFileName, joinPath } from './export-path.ts';
import { JobStatus } from './JobStatus.tsx';
import { useUsageFormats } from './useUsageFormats.ts';

/** Bật phải qua hộp xác nhận (transcript có thể chứa mã nguồn, dữ liệu nhạy cảm); tắt thì tắt ngay. */
function TranscriptToggle({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  const { t } = useTranslation('f13');
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  return (
    <>
      <label className="au-check">
        <input ref={box} type="checkbox" checked={checked} onChange={(e) => (e.target.checked ? setAsking(true) : onChange(false))} />
        {t('export.transcripts')}
      </label>
      <AlertDialog.Root open={asking} onOpenChange={setAsking}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="dlg-overlay" />
          {/* Hộp mở không qua Trigger nên Radix không biết trả focus về đâu. */}
          <AlertDialog.Content
            className="dlg-content"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              box.current?.focus();
            }}
          >
            <AlertDialog.Title className="dlg-title">{t('export.confirm.title')}</AlertDialog.Title>
            <AlertDialog.Description>{t('export.confirm.body')}</AlertDialog.Description>
            <div className="dlg-actions">
              <AlertDialog.Cancel asChild>
                <button type="button" className="sh-btn">
                  {t('export.confirm.no')}
                </button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button type="button" className="sh-btn" onClick={() => onChange(true)}>
                  {t('export.transcripts')}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}

function Result({ r }: { r: ExportResult }) {
  const { t } = useTranslation('f13');
  const { count } = useUsageFormats();
  return (
    <>
      <p>
        <span aria-hidden="true">✓ </span>
        {t('export.done', { n: count(r.count) })} <code className="au-path">{visibleName(r.path)}</code>
      </p>
      {!r.auditRecorded && <p className="au-warn">{t('export.notRecorded')}</p>}
    </>
  );
}

const FAILURES: Readonly<Record<string, 'exists' | 'notWritable'>> = { conflict: 'exists', invalid_input: 'notWritable' };

export interface ExportPanelProps {
  id: string;
  /** null = khoảng ngày của bộ lọc đang sai (thanh lọc đã báo): không xuất được. */
  filter: AuditFilter | null;
  job: JobRunner<ExportResult>;
  view: JobView<ExportResult>;
}

export function ExportPanel({ id, filter, job, view }: ExportPanelProps) {
  const { t } = useTranslation('f13');
  const engine = useEngine();
  const dirId = useId();
  const start = useRef<HTMLButtonElement>(null);
  const [transcripts, setTranscripts] = useState(false);
  const [typed, setTyped] = useState('');
  const dialog = window.aidev?.dialog;
  const blocked = isBusy(view) || filter === null || (!dialog && typed.trim() === '');
  const run = () => {
    if (blocked) return;
    void job.start(async () => {
      const dir = dialog ? await dialog.pickFolder() : typed.trim();
      if (!dir) return null;
      return engine.call('audit.export', { filter, path: joinPath(dir, exportFileName(new Date())), includeTranscripts: transcripts });
    });
  };
  return (
    <section id={id} className="au-panel" aria-label={t('export.action')}>
      <p className="au-note">{t('export.scope')}</p>
      <div className="au-filters">
        <TranscriptToggle checked={transcripts} onChange={setTranscripts} />
        {!dialog && (
          <span className="au-field">
            <label htmlFor={dirId}>{t('export.dir')}</label>
            <input id={dirId} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </span>
        )}
        <button ref={start} type="button" className="sh-btn" aria-disabled={blocked} onClick={run}>
          {t(dialog ? 'export.pick' : 'export.start')}
        </button>
      </div>
      <JobStatus
        kind="export"
        job={job}
        view={view}
        back={start}
        result={(r) => <Result r={r} />}
        failure={(code) => t(`export.${FAILURES[code] ?? 'failed'}`, { code })}
      />
    </section>
  );
}
