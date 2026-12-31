// Chọn quy trình có sẵn trong repo để "Soạn workflow" chuyển thành workflow (F05 R13; T-05-50): nút cạnh "Soạn workflow", hộp chọn, ô đã chọn.
import { REPO_OUTLINE_LIMITS, REPO_SOURCE_KINDS, type RepoSource } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../common/visibleText.ts';
import './process.css';

interface PickerProps {
  projectId: string;
  picked: readonly string[];
  onPick(paths: readonly string[]): void;
}

const nameOf = (f: RepoSource) => (f.name === undefined ? f.path : `/${f.name}`);

function PickDialog({ projectId, picked, onPick }: PickerProps) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const [chosen, setChosen] = useState(picked);
  const [filter, setFilter] = useState('');
  const q = useQuery({ ...engineQuery(engine, 'workflow.repoSources', { projectId }), staleTime: 0 });
  const needle = filter.trim().toLowerCase();
  const shown = (q.data?.files ?? []).filter((f) => `${nameOf(f)} ${f.path}`.toLowerCase().includes(needle));
  const toggle = (path: string) => setChosen((cur) => (cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path]));
  return (
    <DialogFrame title={t('process.title')} description={t('process.about')} cancel={t('process.cancel')} submit={t('process.submit', { count: chosen.length })} onSubmit={() => onPick(chosen)}>
      <input type="search" className="sh-input" aria-label={t('process.filter')} placeholder={t('process.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      {q.isError && <p className="sh-error-line" role="alert">{t('process.failed', { code: toApiError(q.error).code })}</p>}
      {q.data && shown.length === 0 && <p className="sh-hint">{t('process.empty')}</p>}
      <div className="ch-process-list">
        {REPO_SOURCE_KINDS.map((kind) => {
          const files = shown.filter((f) => f.kind === kind);
          return files.length === 0 ? null : (
            <fieldset key={kind}>
              <legend>{t(`process.kind.${kind}`)}</legend>
              {files.map((f) => (
                <label key={f.path}>
                  <input type="checkbox" checked={chosen.includes(f.path)} disabled={!chosen.includes(f.path) && chosen.length >= REPO_OUTLINE_LIMITS.pick} onChange={() => toggle(f.path)} />
                  <span>{visibleCode(nameOf(f))}</span>
                  {f.name !== undefined && <span className="sh-hint">{visibleCode(f.path)}</span>}
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>
    </DialogFrame>
  );
}

export function ProcessButton({ disabled, onPick, ...rest }: PickerProps & { disabled: boolean }) {
  const { t } = useTranslation('f04');
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="ch-draft" title={t('process.hint')} disabled={disabled}>
          {t('process.button')}
        </button>
      </Dialog.Trigger>
      {/* React đưa sự kiện của hộp lên form chat bao ngoài: không chặn thì chọn xong là gửi luôn tin đang gõ. */}
      {open && (
        <div onSubmit={(e) => e.stopPropagation()}>
          <PickDialog {...rest} onPick={(paths) => (onPick(paths), setOpen(false))} />
        </div>
      )}
    </Dialog.Root>
  );
}

/** Các file đã chọn, bỏ được từng file. Chỉ đi cùng "Soạn workflow", không đi cùng "Gửi". */
export function PickedProcess({ picked, onPick }: Omit<PickerProps, 'projectId'>) {
  const { t } = useTranslation('f04');
  if (picked.length === 0) return null;
  return (
    <div className="ch-process">
      <span className="sh-hint">{t('process.picked')}</span>
      <ul aria-label={t('process.picked')}>
        {picked.map((path) => (
          <li key={path}>
            {visibleCode(path)}
            <button type="button" className="icon-btn" aria-label={t('process.remove', { path: visibleCode(path) })} onClick={() => onPick(picked.filter((p) => p !== path))}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
