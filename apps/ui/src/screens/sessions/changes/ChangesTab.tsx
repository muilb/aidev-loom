// Tab Thay đổi của màn session (F03 R5, T-03-18): file của diff `base..HEAD` (+/−, nhị phân, đổi tên), đánh dấu
// đường dẫn bảo vệ / runner config (policy trong snapshot, 02 §8); bung một file mới tải hunk của file đó. Đầu tab có tổng và
// "Mở tất cả" / "Thu tất cả" (T-03-35).
// Danh sách đến từ `useSessionDiff` ở `SessionView` (dùng chung để đếm số file trên tab).
import type { DiffFileView, Id } from '@aidev/contracts';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { diffFileCount, diffTotals, FILE_STATUS_SYMBOL, hunkBodyLines, hunkLineKinds, hunkLineNumbers } from './model.ts';
import { useSessionIterations } from '../steps/useSessionIterations.ts';
import { useOpenFiles } from './useOpenFiles.ts';
import { useFileHunks, useRangeDiff, type DiffList, type DiffRange } from './useSessionDiff.ts';
import './changes.css';

/** File cần mở ngay (bấm từ thẻ duyệt, thẻ reviewer): object mới cho mỗi lần bấm. */
type OpenFile = { path: string; line: number | null } | null;

interface HunksProps {
  sessionId: Id;
  file: string;
  onSettled: (path: string) => void;
  /** Dòng của bản mới cần cuộn tới (F07 §5); dòng không có trong diff thì thôi. */
  target: OpenFile;
  range: DiffRange | undefined;
}

function Hunks({ sessionId, file, onSettled, target, range }: HunksProps) {
  const { t } = useTranslation('f03');
  const hitLine = useRef<HTMLSpanElement>(null);
  const q = useFileHunks(sessionId, file, range);
  const done = !q.isFetching;
  useEffect(() => {
    if (done) onSettled(file);
  }, [done, file, onSettled]);
  const loaded = q.data !== undefined;
  useEffect(() => {
    if (loaded && target) hitLine.current?.scrollIntoView({ block: 'center' });
  }, [loaded, target]);
  if (q.error) return <p className="cg-error" role="alert">{t('changes.fileFailed', { code: toApiError(q.error).code })}</p>;
  if (!q.data) return <p role="status">{t('common:status.loading')}</p>;
  if (q.data.binary) return <p className="cg-note">{t('changes.binaryBody')}</p>;
  const lines = hunkBodyLines(q.data.hunks);
  if (lines.length === 0) return <p className="cg-note">{t('changes.noContent')}</p>;
  const kinds = hunkLineKinds(lines);
  const numbers = hunkLineNumbers(lines);
  const hit = target?.line == null ? -1 : numbers.findIndex((x, i) => kinds[i] !== 'del' && Number(x.trim().split(/\s+/).at(-1)) === target.line);
  return (
    <>
      {q.data.truncated && <p className="cg-note">{t('changes.truncated')}</p>}
      <pre className="cg-hunks">
        {lines.map((line, i) => (
          <span key={i} ref={i === hit ? hitLine : undefined} className={`cg-line cg-${kinds[i] ?? 'ctx'}${i === hit ? ' cg-hit' : ''}`} data-no={numbers[i]}>
            {visibleCode(line)}
            {'\n'}
          </span>
        ))}
      </pre>
    </>
  );
}

interface FileRowProps {
  sessionId: Id;
  f: DiffFileView;
  openFile: OpenFile;
  files: ReturnType<typeof useOpenFiles>;
  range: DiffRange | undefined;
}

function FileRow({ sessionId, f, openFile, files, range }: FileRowProps) {
  const { t } = useTranslation('f03');
  const open = files.isOpen(f.path);
  const { open: openPath } = files;
  const bodyId = useId();
  const row = useRef<HTMLButtonElement>(null);
  const hit = openFile?.path === f.path ? openFile : null;
  useEffect(() => {
    if (!hit) return;
    openPath(hit.path);
    row.current?.focus();
  }, [hit, openPath]);
  return (
    <li className={`cg-file cg-${f.status}`}>
      <button ref={row} type="button" className="cg-row" aria-expanded={open} aria-controls={bodyId} onClick={() => files.toggle(f.path)}>
        <span className="cg-symbol" aria-hidden>
          {FILE_STATUS_SYMBOL[f.status]}
        </span>
        <span className="visually-hidden">{t(`changes.status.${f.status}`)}: </span>
        <span className="cg-path">
          {f.oldPath !== undefined && (
            <>
              <bdi>{visibleName(f.oldPath)}</bdi> →{' '}
            </>
          )}
          <bdi>{visibleName(f.path)}</bdi>
        </span>
        {f.binary ? (
          <span className="cg-tag">{t('changes.binary')}</span>
        ) : (
          <span className="cg-count">
            <span className="cg-add">+{f.added}</span> <span className="cg-del">−{f.deleted}</span>
          </span>
        )}
        {f.protected && <span className="cg-tag cg-warn">{t('changes.protected')}</span>}
        {f.runnerConfig && <span className="cg-tag cg-warn">{t('changes.runnerConfig')}</span>}
      </button>
      {open && (
        <div id={bodyId} className="cg-body">
          <Hunks sessionId={sessionId} file={f.path} onSettled={files.settled} target={hit} range={range} />
        </div>
      )}
    </li>
  );
}

/** Thay đổi của riêng một vòng (F03 R12), mở từ "Diff vòng này". Vòng còn chạy mà có commit mới thì xem tới commit mới nhất của vòng. */
export function RoundChanges({ sessionId, range: opened, onLeave }: { sessionId: Id; range: DiffRange; onLeave: () => void }) {
  const { t } = useTranslation('f03');
  const now = useSessionIterations(sessionId, true).data?.find((r) => r.iteration === opened.iteration)?.commits;
  const range = now ? { iteration: opened.iteration, ...now } : opened;
  const diff = useRangeDiff(sessionId, range);
  return (
    <>
      <p className="cg-range" role="status">
        {t('rounds.viewing', { n: range.iteration })}
        <button type="button" className="sh-btn" onClick={(e) => {
          e.currentTarget.closest('.sv-body')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(); // nút biến mất (NFR-09)
          onLeave();
        }}>{t('rounds.viewAll')}</button>
      </p>
      <ChangesTab sessionId={sessionId} diff={diff} range={range} />
    </>
  );
}

interface ChangesTabProps {
  sessionId: Id;
  diff: UseQueryResult<DiffList>;
  openFile?: OpenFile;
  range?: DiffRange;
}

export function ChangesTab({ sessionId, diff, openFile = null, range }: ChangesTabProps) {
  const { t } = useTranslation('f03');
  const files = useOpenFiles(diff.data?.files);
  // Làm mới lỗi tạm thời sau khi đã có danh sách: giữ danh sách cũ, báo lỗi phía trên.
  const error = diff.error ? <p className="cg-error" role="alert">{t('changes.loadFailed', { code: toApiError(diff.error).code })}</p> : null;
  if (!diff.data) return error ?? <p role="status">{t('common:status.loading')}</p>;
  if (diff.data.files.length === 0) return error ?? <p className="cg-note">{t(range ? 'rounds.noChange' : 'changes.empty')}</p>;
  const total = diffTotals(diff.data.files);
  return (
    <div className="cg">
      {error}
      <div className="cg-bar">
        <span className="cg-total">
          {t('changes.total', { count: diffFileCount(diff.data) })} <span className="cg-add">+{total.added}</span> <span className="cg-del">−{total.deleted}</span>
          {diff.data.moreFiles > 0 && ` ${t('changes.totalPartial', { count: diff.data.files.length })}`}
        </span>
        <button type="button" className="sh-btn" onClick={files.openAll}>
          {t('changes.openAll')}
        </button>
        <button type="button" className="sh-btn" onClick={files.closeAll}>
          {t('changes.closeAll')}
        </button>
      </div>
      <ul className="cg-list" aria-label={range ? t('rounds.listLabel', { n: range.iteration }) : t('changes.listLabel')}>
        {diff.data.files.map((f) => (
          <FileRow key={f.path} sessionId={sessionId} f={f} openFile={openFile} files={files} range={range} />
        ))}
      </ul>
      {diff.data.moreFiles > 0 && <p className="cg-note">{t('changes.moreFiles', { count: diff.data.moreFiles })}</p>}
    </div>
  );
}
