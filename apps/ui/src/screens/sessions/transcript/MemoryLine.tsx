// Dòng Memory dưới lượt agent mở đầu một step run (F03 R14, AC-03-13): "Memory: N mục (a engine, b Jev) · ≈ T token
// (mức, chiến lược)", bấm để bung danh sách theo cấp kèm điểm + lý do, mục cắt vì trần, mục agent tự đọc (dấu riêng)
// và dòng "<chiến lược shadow>: +a / −b mục". Số liệu lấy nguyên từ `session.memoryUsage`.
// Step run không có bản ghi nào, hoặc engine chưa trả được → không có dòng (không chèn dòng rỗng, F15 R32).
import type { Id, SessionMemoryUsageGroup } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { CHOSEN_REASONS, compactTokens, summarizeMemory, type InjectedRecord, type MemorySummary } from './memory.ts';

export const MEMORY_USAGE_KEY = 'session.memoryUsage';

/** `version` đổi (lượt agent kết thúc) → tải lại: mục agent tự đọc được ghi trong lúc lượt chạy. */
export function useStepMemory(sessionId: Id, stepRunId: Id, version: number) {
  const engine = useEngine();
  return useQuery({
    queryKey: [MEMORY_USAGE_KEY, sessionId, stepRunId, version],
    queryFn: async (): Promise<SessionMemoryUsageGroup | null> => {
      const page = await engine.call('session.memoryUsage', { sessionId, stepRunId, limit: 1 });
      return page.items.find((g) => g.stepRunId === stepRunId) ?? null;
    },
    retry: false,
  });
}

function Item({ r }: { r: InjectedRecord }) {
  const { t, i18n } = useTranslation('f03');
  return (
    <li className="tr-mem-item">
      <code>{r.unitId}</code> · {r.scope} · {t('transcript.memory.tokens', { tokens: compactTokens(r.tokensEst, i18n.language) })}
      {r.score !== null && <> · {t('transcript.memory.score', { score: r.score.toLocaleString(i18n.language, { maximumFractionDigits: 2 }) })}</>} ·{' '}
      <span className={`tr-mem-reason tr-mem-reason-${r.reason}`}>{t(`transcript.memory.reason.${r.reason}`)}</span>
    </li>
  );
}

function Details({ s, id }: { s: MemorySummary; id: string }) {
  const { t, i18n } = useTranslation('f03');
  return (
    <div id={id} className="tr-mem-detail">
      {s.byLevel.map((g) => (
        <section key={g.level} aria-label={t(`transcript.memory.level.${g.level}`)}>
          <p className="tr-label">{t(`transcript.memory.level.${g.level}`)}</p>
          <ul>
            {g.records.map((r) => (
              <Item key={`${r.unitId}:${r.level}`} r={r} />
            ))}
          </ul>
        </section>
      ))}
      {s.cut.length > 0 && (
        <section aria-label={t('transcript.memory.cut')}>
          <p className="tr-label">{t('transcript.memory.cut')}</p>
          <ul>
            {s.cut.map((r) => (
              <Item key={`${r.unitId}:${r.level}`} r={r} />
            ))}
          </ul>
        </section>
      )}
      {s.reads.length > 0 && (
        <section aria-label={t('transcript.memory.reads')}>
          <p className="tr-label">{t('transcript.memory.reads')}</p>
          <ul>
            {s.reads.map((r, i) => (
              <li key={`${r.unitId}:${i}`} className="tr-mem-item tr-mem-read">
                <span className="tr-mem-badge">{t('transcript.memory.readMark')}</span> <code>{r.unitId}</code> · {r.scope} ·{' '}
                {t('transcript.memory.bytes', { bytes: r.bytesRead.toLocaleString(i18n.language) })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.moreRecords > 0 && <p className="tr-note">{t('transcript.memory.more', { count: s.moreRecords })}</p>}
    </div>
  );
}

export function MemoryLine({ sessionId, stepRunId, version }: { sessionId: Id; stepRunId: Id; version: number }) {
  const { t, i18n } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const q = useStepMemory(sessionId, stepRunId, version);
  const s = useMemo(() => (q.data ? summarizeMemory(q.data) : null), [q.data]);
  if (!s) return null;

  const reasons = CHOSEN_REASONS.filter((r) => s.byReason[r] > 0)
    .map((r) => t(`transcript.memory.byReason.${r}`, { count: s.byReason[r] }))
    .join(', ');
  const setting = [s.level, s.strategy].filter((x): x is string => x !== null).join(', ');
  return (
    <div className="tr-mem">
      <button type="button" className="tr-mem-line" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>{' '}
        {t('transcript.memory.count', { count: s.count })}
        {reasons !== '' && ` (${reasons})`}
        {` · ${t('transcript.memory.tokens', { tokens: compactTokens(s.tokens, i18n.language) })}`}
        {setting !== '' && ` (${setting})`}
        {s.reads.length > 0 && ` · ${t('transcript.memory.readCount', { count: s.reads.length })}`}
      </button>
      {s.shadow.map((d) => (
        <p key={d.strategy} className="tr-mem-shadow">
          {t('transcript.memory.shadow', { strategy: d.strategy, added: d.added, removed: d.removed })}
        </p>
      ))}
      {open && <Details s={s} id={detailId} />}
    </div>
  );
}
