// Dòng báo của gợi ý workflow (F02 R10e; T-02-18): gửi gì, lúc nào, tới đâu, đã gửi mấy lần; luôn hiện khi gợi ý đang bật. Kèm nút tắt.
import { WORKFLOW_SUGGEST_LIMITS } from '@aidev/contracts';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SUGGEST_DELAY_MS, type SuggestLine } from './suggest.ts';

/** Con số trong câu chữ lấy từ hằng số: trần chung với engine, và thời gian ngừng gõ của hộp này. */
const LIMITS: Partial<Record<SuggestLine['kind'], { max?: number; min?: number; seconds?: number }>> = {
  ask: { seconds: SUGGEST_DELAY_MS / 1000 },
  full: { max: WORKFLOW_SUGGEST_LIMITS.perDialog },
  dayFull: { max: WORKFLOW_SUGGEST_LIMITS.perDay },
  tooFew: { min: WORKFLOW_SUGGEST_LIMITS.minWorkflows },
  tooMany: { max: WORKFLOW_SUGGEST_LIMITS.maxWorkflows },
};

/** Câu chung luôn kèm số lần; câu khác chỉ kèm khi đã gửi; hai câu chạm trần thì tự nói số rồi. */
const showSent = (line: SuggestLine): line is Exclude<SuggestLine, { kind: 'off' }> =>
  line.kind === 'ask' || (line.kind !== 'off' && line.kind !== 'full' && line.kind !== 'dayFull' && line.sent > 0);

export function SuggestNotice({ line, onTurnOff }: { line: SuggestLine | null; onTurnOff(): void }) {
  const { t } = useTranslation('f02');
  const box = useRef<HTMLDivElement>(null);
  if (line === null) return null;
  const failed = line.kind === 'off' && line.error !== null;
  return (
    <div ref={box} className="ns-suggest" tabIndex={-1}>
      <p className="ns-hint" role={line.kind === 'off' ? 'status' : undefined}>
        {line.kind !== 'off' ? t(`suggest.${line.kind}`, { host: line.host, ...LIMITS[line.kind] }) : line.error ? t('suggest.offFailed', { code: line.error.code }) : t('suggest.off')}
        {showSent(line) && ` ${t('suggest.sent', { count: line.sent, max: WORKFLOW_SUGGEST_LIMITS.perDialog })}`}
      </p>
      {(line.kind !== 'off' || failed) && (
        <button
          type="button"
          className="sh-btn"
          onClick={() => {
            box.current?.focus(); // nút biến mất sau khi tắt (NFR-09)
            onTurnOff();
          }}
        >
          {t('suggest.turnOff')}
        </button>
      )}
    </div>
  );
}
