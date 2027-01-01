// Sau khi bấm "Tạo PR" (F15 R39): link PR, hoặc commit nằm ở branch nào và làm tiếp thế nào. Làm lại thì gửi đúng mã của lần chốt đó, nên không ra
// commit hay PR thứ hai.
import type { ApiOutput } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shown } from './note-text.ts';
import { PrLink } from '../PrLink.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../engine/transport.ts';
import { useOriginBlocked } from '../useOriginBlocked.ts';
import type { Explain } from './NoteForm.tsx';
import type { Batch } from './usePreview.ts';

/** `unpushed`: đã có commit ở branch này mà chưa đẩy được; `cause`: `origin` khác địa chỉ project đã ghi nhận (F10 R5). */
export type Made = { batch: Batch } & ({ out: ApiOutput<'memory.lessons.createPr'>; unpushed?: never } | { unpushed: string; cause?: 'remote_changed'; out?: never });

function Result({ made }: { made: Made }) {
  const { t } = useTranslation('f15');
  const branch = shown(made.out ? made.out.branch : made.unpushed);
  if (!made.out) {
    return (
      <>
        <p className="sh-warn-line">{t('notes.make.unpushed', { branch })}</p>
        {made.cause === 'remote_changed' && <p className="sh-hint">{t('notes.make.remoteChanged')}</p>}
      </>
    );
  }
  const { prUrl, compareUrl, fallbackReason } = made.out;
  if (prUrl !== null) return <p>{t('notes.make.made')} <PrLink url={prUrl} /></p>;
  return (
    <>
      <p>{t(compareUrl === undefined ? 'notes.make.onBranch' : 'notes.make.pushed', { branch })} {compareUrl !== undefined && <PrLink url={compareUrl} />}</p>
      {fallbackReason && <p className="sh-hint">{t(`f03:header.git.fallback.${fallbackReason}`)}</p>}
    </>
  );
}

/** Tạo PR cho đúng bản đã xem. Có commit mà chưa đẩy được thì vẫn là kết quả, không phải lỗi. */
export async function createLessonsPr(engine: EngineTransport, projectId: string, batch: Batch): Promise<Made> {
  try {
    return { batch, out: await engine.call('memory.lessons.createPr', { projectId, ...batch }) };
  } catch (err) {
    const { reason, details } = toApiError(err);
    if (reason !== 'push_failed') throw err;
    const branch = details?.['branch'];
    return { batch, unpushed: typeof branch === 'string' ? branch : '', ...(details?.['cause'] === 'remote_changed' && { cause: 'remote_changed' as const }) };
  }
}

export function MadeStep({ projectId, made, explain, onMade, onDone }: { projectId: string; made: Made; explain?: Explain; onMade(made: Made): void; onDone(): void }) {
  const { t } = useTranslation('f15');
  const engine = useEngine();
  const originBlocked = useOriginBlocked();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => void box.current?.focus(), []);
  useEffect(() => void (!made.out && made.cause === 'remote_changed' && originBlocked()), [made, originBlocked]);
  const again = async () => {
    setBusy(true);
    setError(null);
    try {
      onMade({ batch: made.batch, out: await engine.call('memory.lessons.createPr', { projectId, ...made.batch }) });
    } catch (err) {
      const { code, details } = toApiError(err);
      const changed = details?.['cause'] === 'remote_changed';
      if (changed) originBlocked();
      setError(changed ? t('notes.make.remoteChanged') : explain?.(err) ?? t('notes.make.failed', { code }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={box} className="nt-made" tabIndex={-1} aria-label={t('notes.make.result')}>
      <div role="status"><Result made={made} /></div>
      {error !== null && <p className="sh-error-line" role="alert">{error}</p>}
      <div className="nt-actions">
        {!made.out?.prUrl && <button type="button" className="sh-btn" disabled={busy} onClick={() => void again()}>{t('notes.make.again')}</button>}
        <button type="button" className="sh-btn" disabled={busy} onClick={onDone}>{t('notes.make.done')}</button>
      </div>
    </section>
  );
}
