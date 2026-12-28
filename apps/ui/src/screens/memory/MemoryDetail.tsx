// Chi tiết một mục memory (F15 R55 phần Phase 2; T-15-17): `memory.get` — tiêu đề, loại, phạm vi, trạng thái, nhãn "cần xác
// minh", tóm tắt, thân, đường dẫn áp dụng, tag, liên kết và backlink, nguồn, số lần dùng 30 ngày trên máy này. Nội dung đã
// che secret ở engine (INV-12) và che lại khi hiện (`text.ts`, AC-15-20 phần UI). Bấm liên kết / backlink mở mục đó.
import type { ApiOutput, MemoryUnit, SourceRef } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { shownName, shownText } from './text.ts';
import { useMemoryEntry } from './useMemory.ts';

function sourceText(s: SourceRef): string {
  return [s.session && `session ${s.session}`, s.pr !== undefined && `PR #${s.pr}`, s.sha, s.doc, s.wiki && `wiki:${s.wiki}`].filter(Boolean).join(' · ');
}

function Links({ label, ids, onOpen }: { label: string; ids: readonly string[]; onOpen(id: string): void }) {
  if (ids.length === 0) return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <ul className="mm-links">
          {ids.map((id) => (
            <li key={id}>
              <button type="button" className="sh-btn" onClick={() => onOpen(id)}>
                <bdi>{shownName(id)}</bdi>
              </button>
            </li>
          ))}
        </ul>
      </dd>
    </>
  );
}

function Facts({ u, data, onOpen }: { u: MemoryUnit; data: ApiOutput<'memory.get'>; onOpen(id: string): void }) {
  const { t } = useTranslation('f15');
  const list = (xs: readonly string[]) => xs.map((x, n) => <code key={n}><bdi>{shownName(x)}</bdi></code>);
  return (
    <dl className="mm-facts">
      {u.paths.length > 0 && (
        <>
          <dt>{t('detail.paths')}</dt>
          <dd className="mm-codes">{list(u.paths)}</dd>
        </>
      )}
      {u.tags.length > 0 && (
        <>
          <dt>{t('detail.tags')}</dt>
          <dd className="mm-codes">{list(u.tags)}</dd>
        </>
      )}
      <Links label={t('detail.links')} ids={u.links} onOpen={onOpen} />
      <Links label={t('detail.backlinks')} ids={data.backlinks} onOpen={onOpen} />
      {u.provenance.sources !== undefined && u.provenance.sources.length > 0 && (
        <>
          <dt>{t('detail.sources')}</dt>
          <dd className="mm-codes">{list(u.provenance.sources.map(sourceText))}</dd>
        </>
      )}
      {u.provenance.path !== undefined && (
        <>
          <dt>{t('detail.file')}</dt>
          <dd className="mm-codes">{list([u.provenance.path])}</dd>
        </>
      )}
      <dt>{t('detail.usage')}</dt>
      <dd>
        {t('row.usage', { injected: data.injected30d, read: data.read30d })}
        {data.lastSessionId !== null && (
          <>
            {' · '}
            {t('detail.lastSession')} <code>{data.lastSessionId}</code>
          </>
        )}
      </dd>
    </dl>
  );
}

export function MemoryDetail({ projectId, id, onOpen }: { projectId: string; id: string; onOpen(id: string): void }) {
  const { t } = useTranslation('f15');
  const q = useMemoryEntry(projectId, id);
  if (q.isError) {
    return (
      <p className="mm-error" role="alert">
        {t('detail.loadFailed', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('list.retry')}
        </button>
      </p>
    );
  }
  if (q.data === undefined) return <p role="status">{t('common:status.loading')}</p>;
  const u = q.data.unit;
  const body = u.body ?? '';
  return (
    <article className="mm-detail" aria-labelledby="mm-detail-title">
      <h2 id="mm-detail-title">
        <bdi>{shownName(u.title)}</bdi>
      </h2>
      <p className="mm-item-meta">
        <code>
          <bdi>{shownName(u.id)}</bdi>
        </code>{' '}
        · {u.kind} · {t(`scope.${u.scope}`)} · {t(`status.${u.status}`)}
      </p>
      {u.needsVerify !== undefined && (
        <p className="mm-item-warn" role="note">
          ⚠ {t('row.needsVerify')}: <bdi>{shownText(u.needsVerify.reason)}</bdi>
        </p>
      )}
      <div className="mm-cols">
        {(u.summary !== '' || body !== '') && (
          <div className="mm-content">
            {u.summary !== '' && (
              <p className="mm-summary">
                <bdi>{shownText(u.summary)}</bdi>
              </p>
            )}
            {body !== '' && (
              <pre className="mm-body" aria-label={t('detail.body')}>
                {shownText(body)}
              </pre>
            )}
          </div>
        )}
        <Facts u={u} data={q.data} onOpen={onOpen} />
      </div>
    </article>
  );
}
