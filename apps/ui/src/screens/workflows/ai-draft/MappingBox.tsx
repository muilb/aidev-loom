// Đối chiếu quy trình cũ với bản nháp (F05 R13, AC-05-24; T-05-50): kết luận, bảng "bước cũ → bước mới", mục "Chưa dùng tới". Chỉ để xem.
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import type { AiDraft } from './useDraftReview.ts';
import type { MappingState } from './useMapping.ts';

export function MappingBox({ mapping: { map, fit }, state }: { mapping: AiDraft['mapping']; state: MappingState }) {
  const { t } = useTranslation('f05');
  if (map.length === 0) return null;
  const { unused, error } = state;
  return (
    <section className="sh-card wf-map" aria-labelledby="wf-map-title">
      <h3 id="wf-map-title">{t('aiMap.title')}</h3>
      {fit !== undefined && <p>{t(`aiMap.fit.${fit}`)}</p>}
      {error !== null && (
        <p className="sh-error-line" role="alert">
          {t('aiMap.failed', { code: toApiError(error).code })}{' '}
          <button type="button" className="sh-btn" onClick={state.retry}>
            {t('list.retry')}
          </button>
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{t('aiMap.from')}</th>
            <th scope="col">{t('aiMap.to')}</th>
            <th scope="col">{t('aiMap.note')}</th>
          </tr>
        </thead>
        <tbody>
          {map.map((r, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td>
                {visibleCode(r.from)}
                {r.source && <span className="sh-hint">{[r.source.path, r.source.heading].flatMap((s) => (s === undefined ? [] : [visibleCode(s)])).join(' › ')}</span>}
              </td>
              <td>
                {r.to.length === 0 ? t('aiMap.none') : r.to.map(visibleName).join(', ')}
                {r.manual === true && <span className="sh-hint">{t('aiMap.manual')}</span>}
              </td>
              <td>{visibleCode(r.note)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {unused.length > 0 && (
        <section aria-labelledby="wf-map-unused">
          <h4 id="wf-map-unused">{t('aiMap.unused')}</h4>
          <ul>
            {unused.map(({ path, heading }, i) => (
              <li key={i}>{heading === undefined ? visibleCode(path) : t('aiMap.unusedHeading', { path: visibleCode(path), line: heading.line, heading: visibleCode(heading.text) })}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
