// Một dòng kết quả check: tab Kiểm tra của session (F03 R6, F08 §5), Self-test và Chạy thử ở tab Checks của project (F08 R7, R15). Tên trạng
// thái đi kèm ký hiệu cho trình đọc màn hình (NFR-09: ký hiệu + chữ, màu chỉ bổ trợ).
import type { CHECK_RESULT_STATUSES, CheckResultView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { formatElapsed } from '../screens/sessions/common/useNow.ts';
import { visibleCode, visibleName } from '../screens/sessions/common/visibleText.ts';
import './check-row.css';

type CheckStatus = (typeof CHECK_RESULT_STATUSES)[number];

const CHECK_SYMBOL: Record<CheckStatus, string> = { passed: '✓', failed: '✕', env_error: '⚠', cancelled: '⊘' };

/** Pass dùng lại kết quả cũ (F08 R5) hiện `⟳` thay cho `✓`. */
function checkSymbol(r: Pick<CheckResultView, 'status' | 'cached'>): string {
  return r.cached && r.status === 'passed' ? '⟳' : CHECK_SYMBOL[r.status];
}

/** `file:line` của finding; thiếu dòng → chỉ file; không file → null. */
function findingLocation(f: { file: string | null; line: number | null }): string | null {
  if (f.file === null) return null;
  const file = visibleName(f.file);
  return f.line === null ? file : `${file}:${f.line}`;
}

export function CheckRow({ r }: { r: CheckResultView }) {
  const { t } = useTranslation('f03');
  return (
    <li className={`ck-check ck-${r.status}`}>
      <div className="ck-line">
        <span className="ck-symbol" aria-hidden>
          {checkSymbol(r)}
        </span>
        <span className="visually-hidden">{t(r.cached ? 'checks.cachedStatus' : `checks.status.${r.status}`)}: </span>
        <span className="ck-name">{r.name}</span>
        <span className="ck-meta">{formatElapsed(r.durationMs)}</span>
        {r.cached && <span className="ck-tag">{t('checks.cached')}</span>}
        {r.flaky && <span className="ck-tag">{t('checks.flaky')}</span>}
        {r.reason && <span className="ck-tag">{t(`checks.reason.${r.reason}`)}</span>}
        {r.exitCode !== null && r.status !== 'passed' && <span className="ck-meta">{t('checks.exitCode', { code: r.exitCode })}</span>}
      </div>
      {r.summary && <p className="ck-summary">{visibleCode(r.summary)}</p>}
      {r.findings.length > 0 && (
        <table className="ck-table">
          <caption className="visually-hidden">{t('checks.findings', { count: r.findings.length })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('f09:findings.severity')}</th>
              <th scope="col">{t('f09:findings.location')}</th>
              <th scope="col">{t('f09:findings.message')}</th>
            </tr>
          </thead>
          <tbody>
            {r.findings.map((f, i) => (
              <tr key={i}>
                <td className={`ck-sev ck-sev-${f.severity}`}>{t(`checks.severity.${f.severity}`)}</td>
                <td className="ck-loc">{findingLocation(f) === null ? '—' : <code><bdi>{findingLocation(f)}</bdi></code>}</td>
                <td className="ck-msg">{visibleCode(f.message)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.outputTail !== null && (
        <details className="ck-output">
          <summary>{t(r.outputTruncated ? 'checks.outputTail' : 'checks.output')}</summary>
          <pre>{visibleCode(r.outputTail)}</pre>
        </details>
      )}
    </li>
  );
}
