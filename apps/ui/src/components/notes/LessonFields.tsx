// Phần sửa được của một bài học ở màn xem trước (F15 R39): id, loại, tóm tắt, hành động với mục đã có, và ô "Nguồn" khi ghi nhớ không có nguồn.
import { MEMORY_ENTRY_LIMITS, MemoryEntryIdSchema, type MemoryLessonEdit } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../DialogField.tsx';
import { shown } from './note-text.ts';
import { looksLikeSource, needsSource, withTarget, type LessonProblem, type PickNote } from './lesson-pick.ts';

export interface LessonEditing {
  /** Chữ đang gõ; `sendableEdit` cho biết phần nào gửi được. */
  edits: ReadonlyMap<string, MemoryLessonEdit>;
  onEdit(noteId: string, edit: MemoryLessonEdit): void;
  /** Mục đã có trong kho, để cập nhật, thay thế hay đánh dấu bỏ. */
  entries: readonly { id: string; title: string }[];
}

/** Thứ tự ở ô chọn; tên gốc chỉ nằm trong nội dung file. */
const TYPES = ['pitfall', 'howto', 'convention', 'decision', 'domain'] as const;
const ACTIONS = ['update', 'supersede', 'deprecate'] as const;
const pickOf = <T extends string>(all: readonly T[], v: string): T | undefined => all.find((x) => x === v);

function Target({ edit, set, entries }: { edit: MemoryLessonEdit; set(e: MemoryLessonEdit): void; entries: LessonEditing['entries'] }) {
  const { t } = useTranslation('f15');
  const { target } = edit;
  const hint = target?.action === 'update' ? t('notes.action.updateHint') : target?.action === 'deprecate' ? t('notes.action.deprecateHint') : undefined;
  const first = entries[0];
  return (
    <div className="sh-dialog-pair">
      <DialogField label={t('notes.action.label')} hint={hint}>
        {(c) => (
          <select {...c} value={target?.action ?? 'new'} disabled={first === undefined} onChange={(e) => {
            const action = pickOf(ACTIONS, e.target.value);
            set(withTarget(edit, action && first && { action, id: target?.id ?? first.id }));
          }}>
            <option value="new">{t('notes.action.new')}</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{t(`notes.action.${a}`)}</option>)}
          </select>
        )}
      </DialogField>
      {target && (
        <DialogField label={t('notes.action.entry')}>
          {(c) => <select {...c} value={target.id} onChange={(e) => set(withTarget(edit, { ...target, id: e.target.value }))}>{entries.map((x) => <option key={x.id} value={x.id}>{shown(x.title)}</option>)}</select>}
        </DialogField>
      )}
    </div>
  );
}

/** `adding`: ở ô thêm ghi nhớ, chưa bắt buộc. */
export function SourceField({ value, refused = false, adding = false, disabled, onChange }: { value: string; refused?: boolean; adding?: boolean; disabled?: boolean; onChange(text: string): void }) {
  const { t } = useTranslation('f15');
  const bad = value.trim() !== '' && !looksLikeSource(value);
  return (
    <DialogField label={t('notes.source.label')} hint={t(adding ? 'notes.source.addHint' : 'notes.source.hint')} error={bad ? t('notes.source.bad') : refused ? t('notes.problem.bad_source') : undefined}>
      {(c) => <input {...c} name="source" required={!adding} disabled={disabled} value={value} placeholder={t('notes.source.example')} onChange={(e) => onChange(e.target.value)} />}
    </DialogField>
  );
}

export function LessonFields({ item, file, codes, p }: { item: PickNote; file: string | undefined; codes: readonly LessonProblem[]; p: LessonEditing }) {
  const { t } = useTranslation('f15');
  const { note } = item;
  const edit = p.edits.get(note.id) ?? {};
  const set = (e: MemoryLessonEdit) => p.onEdit(note.id, e);
  const { type, ...others } = edit;
  const action = edit.target?.action;
  // Chỉ đánh dấu mục cũ thì bài học không được ghi: các ô khác không có tác dụng.
  if (action === 'deprecate') return <div className="nt-form"><Target edit={edit} set={set} entries={p.entries} /></div>;
  // Cập nhật: file là file của mục cũ, không chọn loại thì giữ loại cũ.
  const suggested = action === 'update' ? '' : note.content.outcome === 'failure' ? 'pitfall' : 'howto';
  const id = edit.id ?? (file === undefined ? '' : file.slice(file.lastIndexOf('/') + 1, -'.md'.length));
  const asks = needsSource(note) || edit.source !== undefined || codes.includes('missing_source');
  const summary = edit.summary ?? note.content.next.split('\n')[0]?.slice(0, MEMORY_ENTRY_LIMITS.summaryChars) ?? '';
  return (
    <div className="nt-form">
      {asks && <SourceField value={edit.source ?? ''} refused={codes.includes('bad_source')} onChange={(source) => set({ ...edit, source })} />}
      <div className="sh-dialog-pair">
        {action !== 'update' && (
          <DialogField label={t('notes.id')} error={id === '' || MemoryEntryIdSchema.safeParse(id).success ? undefined : t('notes.idBad')}>
            {(c) => <input {...c} value={id} placeholder={t('notes.idAuto')} onChange={(e) => set({ ...edit, id: e.target.value })} />}
          </DialogField>
        )}
        <DialogField label={t('filter.type')}>
          {(c) => (
            <select {...c} value={type ?? suggested} onChange={(e) => { const next = pickOf(TYPES, e.target.value); set(next ? { ...others, type: next } : others); }}>
              {suggested === '' && <option value="">{t('notes.type.keep')}</option>}
              {TYPES.map((x) => <option key={x} value={x}>{t(`notes.type.${x}`)}</option>)}
            </select>
          )}
        </DialogField>
      </div>
      <DialogField label={t('notes.summary')} error={summary.trim() === '' ? t('notes.summaryNeeded') : summary.length > MEMORY_ENTRY_LIMITS.summaryChars ? t('notes.tooLong', { count: summary.length, max: MEMORY_ENTRY_LIMITS.summaryChars }) : undefined}>
        {(c) => <input {...c} value={summary} onChange={(e) => set({ ...edit, summary: e.target.value })} />}
      </DialogField>
      <Target edit={edit} set={set} entries={p.entries} />
    </div>
  );
}
