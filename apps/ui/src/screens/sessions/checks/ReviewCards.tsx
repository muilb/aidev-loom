// Một lần chạy bước `review` ở tab Kiểm tra (F07 §5, T-07-13): dòng "Ngữ cảnh" và mỗi reviewer một thẻ: agent, kết luận, bảng finding lọc
// theo mức. Bấm vị trí → mở diff tại dòng đó. Tên file, lời finding là chữ của repo hay agent: hiện như dữ liệu.
import { SessionFailReasonSchema, type FindingSeverity, type ReviewerView, type ReviewFindingView, type ReviewRunView, type ReviewUnseen, type SelfReportView, type SessionDetail } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { CopyText } from '../../../components/CopyText.tsx';
import { copyable, reviewMarkdown } from '../../pr-review/markdown.ts';
import { requirementFirst, severitiesOf } from './model.ts';

export interface DiffTarget {
  path: string;
  line: number | null;
}

export interface OpenDiff {
  /** File có trong diff của session; file khác thì vị trí chỉ là chữ. */
  has(path: string): boolean;
  open(target: DiffTarget): void;
}

function Location({ f, diff }: { f: ReviewFindingView; diff: OpenDiff }) {
  const { t } = useTranslation('f03');
  if (f.file === null) return <span className="ck-tag">{t('checks.review.requirement')}</span>;
  const { file: path, line } = f;
  const where = visibleName(line === null ? path : `${path}:${line}`);
  const code = <code><bdi>{where}</bdi></code>;
  if (!diff.has(path)) return code;
  return (
    <button type="button" className="ck-open" aria-label={t('checks.review.openDiff', { where })} onClick={() => diff.open({ path, line })}>
      {code}
    </button>
  );
}

function FindingRow({ f, diff }: { f: ReviewFindingView; diff: OpenDiff }) {
  const { t } = useTranslation('f03');
  const message = visibleCode(f.message);
  return (
    <tr>
      <td className={`ck-sev ck-sev-${f.severity}`}>{t(`checks.severity.${f.severity}`)}</td>
      <td className="ck-loc"><Location f={f} diff={diff} /></td>
      <td className="ck-msg">{f.state === 'dismissed' ? <s>{message}</s> : message}</td>
      <td>{t(`checks.review.state.${f.state}`)}</td>
    </tr>
  );
}

function Findings({ findings, diff }: { findings: readonly ReviewFindingView[]; diff: OpenDiff }) {
  const { t } = useTranslation('f03');
  const id = useId();
  const [picked, setPicked] = useState<FindingSeverity | ''>('');
  const severities = severitiesOf(findings);
  // Mức đang lọc không còn trong danh sách mới đọc lại → coi như không lọc.
  const only = picked !== '' && severities.includes(picked) ? picked : '';
  const shown = requirementFirst(findings).filter((f) => only === '' || f.severity === only);
  if (findings.length === 0) return <p className="ck-note">{t('checks.review.noFindings')}</p>;
  return (
    <>
      {severities.length > 1 && (
        <p className="ck-filter">
          <label htmlFor={id}>{t('checks.review.filter')}</label>{' '}
          <select id={id} value={only} onChange={(e) => setPicked(e.target.value as FindingSeverity | '')}>
            <option value="">{t('checks.review.all')}</option>
            {severities.map((s) => (
              <option key={s} value={s}>
                {t(`checks.severity.${s}`)}
              </option>
            ))}
          </select>
        </p>
      )}
      <table className="ck-table">
        <caption className="visually-hidden">{t('checks.findings', { count: shown.length })}</caption>
        <thead>
          <tr>
            {(['severity', 'location', 'message', 'stateHead'] as const).map((c) => (
              <th key={c} scope="col">
                {t(`f09:findings.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((f) => (
            <FindingRow key={f.id} f={f} diff={diff} />
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Session bắt đầu từ PR: ghi số nhận xét theo mức, không kết luận thay người review (F10 R20). */
function Counts({ findings }: { findings: readonly ReviewFindingView[] }) {
  const { t } = useTranslation('f10');
  if (findings.length === 0) return <span className="ck-meta">{t('result.none')}</span>;
  const parts = severitiesOf(findings).map((s) => t('result.count', { count: findings.filter((f) => f.severity === s).length, severity: t(`f03:checks.severity.${s}`) }));
  return <span className="ck-meta">{parts.join(' · ')}</span>;
}

function ReviewerCard({ r, n, diff, pr }: { r: ReviewerView; n: number; diff: OpenDiff; pr: boolean }) {
  const { t } = useTranslation('f03');
  const title = useId();
  return (
    <section className="ck-reviewer" aria-labelledby={title}>
      <h4 id={title}>
        {t('checks.review.reviewer', { n, provider: r.provider, model: r.model })}{' '}
        {pr ? <Counts findings={r.findings} /> : <span className={`ck-verdict-${r.verdict}`}>{t(`checks.review.verdict.${r.verdict}`)}</span>}
      </h4>
      {(!pr || r.findings.length > 0) && <Findings findings={r.findings} diff={diff} />}
    </section>
  );
}

function Context({ items }: { items: NonNullable<ReviewRunView['output']>['context'] }) {
  const { t, i18n } = useTranslation('f03');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const files = items.filter((c) => c.kind === 'file');
  const inlined = files.filter((c) => c.inlined).length;
  const parts = [
    t('checks.review.context.request'),
    ...(items.length > files.length ? [t('checks.review.context.text', { count: items.length - files.length })] : []),
    ...(files.length > 0 ? [t('checks.review.context.files', { count: files.length, inlined, paths: files.length - inlined })] : []),
  ].join(' + ');
  const line = t('checks.review.context.line', { parts });
  if (items.length === 0) return <p className="ck-note">{line}</p>;
  return (
    <details className="ck-context">
      <summary>{line}</summary>
      <ul>
        {items.map((c, i) => (
          <li key={i}>
            {c.kind === 'file' ? <code><bdi>{visibleName(c.path ?? '')}</bdi></code> : t('checks.review.context.textItem')}{' '}
            <span className="ck-meta">{t(c.inlined ? 'checks.review.context.chars' : 'checks.review.context.pathOnly', { chars: nf.format(c.chars) })}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Diff không vừa prompt (F07 R1, F10 R20): nói rõ AI có thể chưa xem hết bao nhiêu file, và là file nào. */
function Unseen({ unseen, text }: { unseen: ReviewUnseen; text: string }) {
  const { t } = useTranslation('f10');
  const rest = unseen.count - unseen.files.length;
  return (
    <details className="ck-context">
      <summary>{text}</summary>
      <ul>
        {unseen.files.map((f, i) => (
          <li key={i}><code><bdi>{visibleName(f)}</bdi></code></li>
        ))}
        {rest > 0 && <li>{t('result.unseenMore', { count: rest })}</li>}
      </ul>
    </details>
  );
}

/** Bước `agent` có `fail_when` (F06 §5): nói rõ bước tự báo chưa đạt, hay đạt vì người dùng đã bỏ qua lỗi. */
function SelfReport({ self, failed, diff }: { self: SelfReportView; failed: boolean; diff: OpenDiff }) {
  const { t } = useTranslation('f03');
  return (
    <>
      {failed && <p className="ck-note">{t('selfReport.failed')}</p>}
      {self.dismissed && <p className="ck-note">{t('selfReport.dismissed')}</p>}
      <Findings findings={self.findings} diff={diff} />
    </>
  );
}

type FromPr = SessionDetail['fromPr'];

export function ReviewBody({ run, diff, fromPr }: { run: ReviewRunView; diff: OpenDiff; fromPr?: FromPr }) {
  const { t } = useTranslation('f03');
  if (run.self) return <SelfReport self={run.self} failed={run.state === 'failed'} diff={diff} />;
  if (run.output === null) {
    if (run.reason === null) return <p className="ck-note">{t('checks.noOutput')}</p>;
    // Lý do riêng của bước mà chưa có câu chữ thì hiện mã, để không lần dừng nào im lặng.
    const known = SessionFailReasonSchema.safeParse(run.reason);
    const reason = known.success ? t(`failReason.${known.data}`) : run.reason === 'review_invalid' ? t('checks.review.invalid') : run.reason;
    return <p className="ck-note">{t('checks.review.stopped', { reason })}</p>;
  }
  const { checkedSha, context, reviewers, unseen } = run.output;
  const unseenText = unseen === undefined ? null : t('f10:result.unseen', { count: unseen.count, total: unseen.total });
  const findings = fromPr ? copyable(reviewers) : [];
  const markdown = fromPr && findings.length > 0 ? reviewMarkdown({ title: t('f10:result.copyTitle', { number: fromPr.number, sha: checkedSha.slice(0, 7) }), findings, unseen: unseenText }) : null;
  return (
    <>
      <Context items={context} />
      {unseen !== undefined && unseenText !== null && <Unseen unseen={unseen} text={unseenText} />}
      {reviewers.map((r, i) => (
        <ReviewerCard key={r.reporter} r={r} n={i + 1} diff={diff} pr={fromPr !== undefined} />
      ))}
      {markdown !== null && <div className="sh-line"><CopyText key={markdown} text={markdown} label={t('f10:result.copy')} /></div>}
    </>
  );
}
