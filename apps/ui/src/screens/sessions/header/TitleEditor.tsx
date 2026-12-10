// Tiêu đề session sửa được tại chỗ (F03 R1): bấm "Đổi tên" (hoặc F2 khi tiêu đề có focus) → ô nhập;
// Enter lưu (`session.rename`), Escape huỷ. Tiêu đề rỗng / không đổi → không gọi engine.
import { SessionTitleSchema, type ApiError, type SessionDetail } from '@aidev/contracts';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

export interface TitleEditorProps {
  session: SessionDetail;
  onSaved(session: SessionDetail): void;
}

export function TitleEditor({ session, onSaved }: TitleEditorProps) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (draft === null || saving) return;
    const parsed = SessionTitleSchema.safeParse(draft);
    if (!parsed.success || parsed.data === session.title) {
      setDraft(null);
      return;
    }
    setSaving(true);
    try {
      const out = await engine.call('session.rename', { sessionId: session.id, title: parsed.data });
      onSaved(out.session);
      setDraft(null);
      setError(null);
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(null);
      setError(null);
    }
  };

  if (draft === null) {
    return (
      <div className="sh-title-row">
        <h2 className="sh-title" title={session.title}>
          {session.title}
        </h2>
        <button type="button" className="sh-icon-btn" aria-label={t('header.rename')} title={t('header.rename')} onClick={() => setDraft(session.title)}>
          <span aria-hidden="true">✎</span>
        </button>
      </div>
    );
  }
  return (
    <div className="sh-title-row">
      <input
        className="sh-title-input"
        aria-label={t('header.titleInput')}
        value={draft}
        maxLength={200}
        autoFocus
        disabled={saving}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => void save()}
      />
      {error && (
        <p className="sh-error" role="alert">
          {t('header.renameFailed', { code: error.code })}
        </p>
      )}
    </div>
  );
}
