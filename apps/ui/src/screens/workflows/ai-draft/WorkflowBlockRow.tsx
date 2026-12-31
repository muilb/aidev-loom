// Khối workflow nháp trong hội thoại (F04 R12, F05 R12): nút mở bản nháp, hoặc khối sai ở đâu và nút "Nhờ AI sửa lỗi".
import type { WorkflowBlockProblem, WorkflowBlockRead } from '@aidev/contracts';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import { BrokenReply } from '../../sessions/transcript/BrokenReply.tsx';
import { WorkflowDraftContext } from './draft-context.ts';

/** Số lỗi hiện và gửi cho agent; còn lại chỉ báo số. */
const SHOWN = 8;

export function WorkflowBlockRow({ read, latest }: { read: Exclude<WorkflowBlockRead, { state: 'none' }>; latest: boolean }) {
  const { t } = useTranslation('f05');
  const actions = useContext(WorkflowDraftContext);
  if (!actions) return null;
  if (read.state === 'broken') {
    // Tên mục do agent viết ra.
    const lineOf = (p: WorkflowBlockProblem) => (p.reason !== 'field' ? t(`aiBlock.problem.${p.reason}`) : p.field === '' ? t('aiBlock.problem.shape') : t('aiBlock.problem.field', { field: visibleCode(p.field) }));
    const lines = read.problems.slice(0, SHOWN).map(lineOf);
    if (read.problems.length > SHOWN) lines.push(t('aiBlock.more', { count: read.problems.length - SHOWN }));
    return (
      <BrokenReply
        text={{ title: t('aiBlock.broken'), fix: t('aiBlock.fix'), failed: (code) => t('aiBlock.fixFailed', { code }) }}
        lines={lines}
        latest={latest}
        canSend={actions.canSend}
        onFix={() => actions.ask([t('aiBlock.fixMessage'), ...lines.map((l) => `- ${l}`)].join('\n'))}
      />
    );
  }
  const { draft } = read;
  const { open, answering } = actions;
  return (
    <div className="dr-block">
      <span>{t('aiBlock.ready')}</span>
      {latest && open && (
        <button type="button" className="sh-btn sh-btn-primary" disabled={answering} onClick={() => open(draft)}>
          {t('aiBlock.open')}
        </button>
      )}
      {!latest && <span className="sh-hint">{t('aiBlock.old')}</span>}
      {draft.missing.length > 0 && (
        <div className="wf-block-missing">
          <p>{t('aiBlock.missing')}</p>
          <ul>
            {draft.missing.map((m, i) => (
              <li key={i}>{visibleCode(m)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
