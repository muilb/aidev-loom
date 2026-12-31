// Thẻ "Đề xuất checks.yaml" ở tab Checks (F08 R12, R14, R15; T-08-31, T-08-32): nút đọc repo, rồi bản nháp sửa được. Chỉ ghi vào repo khi bấm lưu (R16).
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyJson } from '../../sessions/events/CopyJson.tsx';
import { Card } from '../Card.tsx';
import './checks-draft.css';
import { DraftEditor } from './DraftEditor.tsx';
import { useChecksDraft } from './useChecksDraft.ts';

/** `canPropose`: repo chưa có file ở cả commit cấu hình lẫn thư mục repo. Hết điều kiện mà còn bản đang sửa thì vẫn hiện. */
export function ChecksDraft({ projectId, configSha, canPropose, onSaved }: { projectId: string; configSha: string | null; canPropose: boolean; onSaved(): void }) {
  const { t } = useTranslation('f12');
  const { value, dirty, reading, errorCode, ...draft } = useChecksDraft(projectId, configSha);
  const body = useRef<HTMLDivElement>(null);
  if (!canPropose && !dirty) return null;
  // Nút vừa bấm bị khoá hoặc biến mất: đưa focus về nội dung thẻ (NFR-09).
  const act = (run: () => void) => () => {
    body.current?.focus();
    run();
  };
  const actions = value ? (
    <div className="pj-ck-actions">
      <CopyJson key={value.yaml} text={value.yaml} />
      <button type="button" className="sh-btn" disabled={!dirty} onClick={act(draft.undo)}>
        {t('common:saveBar.undo')}
      </button>
    </div>
  ) : (
    <button type="button" className="sh-btn" disabled={reading} onClick={act(draft.propose)}>
      {t('projects.checks.draft.propose')}
    </button>
  );
  return (
    <Card title={t('projects.checks.draft.title')} actions={actions}>
      <div ref={body} tabIndex={-1}>
        {value ? (
          <DraftEditor projectId={projectId} value={value} configSha={canPropose ? configSha : null} onChange={draft.setYaml} onSaved={() => (onSaved(), draft.undo())} />
        ) : (
          <>
            <p className="sh-hint">{t('projects.checks.draft.hint')}</p>
            <p role="status" className={reading ? undefined : 'pj-error'}>
              {reading ? t('projects.checks.draft.reading') : errorCode !== null && t('projects.checks.draft.proposeError', { code: errorCode })}
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
