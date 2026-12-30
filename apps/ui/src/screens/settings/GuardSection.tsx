// Settings › Bảo mật › Guard (F12 R17, 02 §7.3; T-12-38): danh sách guard cấp app (thêm / sửa / xoá / bật-tắt / đổi thứ tự),
// guard của project chỉ xem, "Thử guard". Tắt và xoá là hạ mức bảo vệ → qua hộp xác nhận (Huỷ nhận focus sẵn).
import { type AppGuard, GUARDS_MAX } from '@aidev/contracts';
import { hashKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraft } from '../../shell/drafts.ts';
import { ProjectGuardList } from '../projects/ProjectRules.tsx';
import { SecurityConfirm } from '../projects/SecurityConfirm.tsx';
import { useProjectConfig, useProjects } from '../projects/hooks.ts';
import '../projects/projects.css';
import { visibleCommand } from '../sessions/common/visibleText.ts';
import { GuardForm } from './GuardForm.tsx';
import { GuardTester } from './GuardTester.tsx';
import { type GuardDraft, type GuardOp, applyGuardOp, draftOf } from './guard-model.ts';
import { useUpdateSettings } from './hooks.ts';

/** Áp một thay đổi lên danh sách vừa đọc lại; danh sách đã khác bản đang hiện → `stale`, không ghi, đọc lại để hiện bản mới. */
function useGuardUpdate() {
  const engine = useEngine();
  const qc = useQueryClient();
  const update = useUpdateSettings();
  return useMutation({
    mutationFn: async (op: GuardOp): Promise<'saved' | 'stale'> => {
      const guards = applyGuardOp((await engine.call('settings.get', {})).security.guards, op);
      if (guards === null) {
        await qc.invalidateQueries({ queryKey: ['settings.get'] });
        return 'stale';
      }
      await update.mutateAsync({ security: { guards } });
      return 'saved';
    },
  });
}

interface ItemProps {
  guard: AppGuard;
  first: boolean;
  last: boolean;
  busy: boolean;
  onOp(op: GuardOp): void;
  onEdit(): void;
  onConfirm(kind: 'toggle' | 'remove'): void;
}

function GuardItem({ guard, first, last, busy, onOp, onEdit, onConfirm }: ItemProps) {
  const { t } = useTranslation('f12');
  const { name } = guard;
  const tools = guard.match?.tools;
  return (
    <li className="st-guard" aria-label={name}>
      <label className="st-option">
        <input
          type="checkbox"
          checked={guard.enabled}
          disabled={busy}
          onChange={() => (guard.enabled ? onConfirm('toggle') : onOp({ type: 'toggle', shown: guard }))}
        />
        <strong>{name}</strong> <span className={guard.enabled ? 'st-ok' : 'st-warn'}>{t(guard.enabled ? 'security.guards.on' : 'security.guards.off')}</span>
      </label>
      <code className="pj-cmd">{visibleCommand(JSON.stringify(guard.run))}</code>
      <p className="st-hint">
        {t('security.guards.summary', {
          tools: tools?.length ? tools.join(', ') : t('security.guards.allTools'),
          mode: t(`security.guards.modeShort.${guard.mode}`),
          timeout: guard.timeout,
        })}
      </p>
      {guard.mode === 'spawn' && <p className="st-warn">{t('security.guards.spawnWarn')}</p>}
      <div className="st-actions">
        <button type="button" className="sh-btn" aria-label={t('security.guards.upLabel', { name })} disabled={busy || first} onClick={() => onOp({ type: 'move', shown: guard, by: -1 })}>
          {t('security.guards.up')}
        </button>
        <button type="button" className="sh-btn" aria-label={t('security.guards.downLabel', { name })} disabled={busy || last} onClick={() => onOp({ type: 'move', shown: guard, by: 1 })}>
          {t('security.guards.down')}
        </button>
        <button type="button" className="sh-btn" aria-label={t('security.guards.editLabel', { name })} disabled={busy} onClick={onEdit}>
          {t('security.guards.edit')}
        </button>
        <button type="button" className="sh-btn" aria-label={t('security.guards.removeLabel', { name })} disabled={busy} onClick={() => onConfirm('remove')}>
          {t('security.guards.remove')}
        </button>
      </div>
    </li>
  );
}

function LoosenConfirm({ ask, onClose, onOp }: { ask: { kind: 'toggle' | 'remove'; guard: AppGuard } | null; onClose(): void; onOp(op: GuardOp): void }) {
  const { t } = useTranslation('f12');
  const kind = ask?.kind ?? 'toggle';
  return (
    <SecurityConfirm
      open={ask !== null}
      onOpenChange={(open) => !open && onClose()}
      onConfirm={() => ask && onOp({ type: ask.kind, shown: ask.guard })}
      title={t(`security.guards.confirm.${kind}.title`, { name: ask?.guard.name ?? '' })}
      body={t('security.guards.confirm.body')}
      risks={[t('security.guards.confirm.risk'), t(`security.guards.confirm.${kind}.undo`)]}
      cancel={t('security.guards.confirm.cancel')}
      yes={t(`security.guards.confirm.${kind}.yes`)}
    />
  );
}

/** Form đang mở: `guard` như lúc mở (null = thêm mới) và nội dung các ô. */
interface OpenForm {
  guard: AppGuard | null;
  fields: GuardDraft;
}

/**
 * Form đang mở. Đã gõ thì nằm ở kho bản nháp nên rời danh mục rồi quay lại vẫn mở đúng form đó (R25); mới mở, hoặc gõ về như cũ,
 * thì chỉ ở component và không tính là chưa lưu.
 */
function useGuardForm() {
  const draft = useDraft<OpenForm | null>('settings/security/guard', null);
  const [pristine, setPristine] = useState<OpenForm | null>(null);
  const open = (guard: AppGuard | null) => setPristine({ guard, fields: draftOf(guard) });
  return {
    form: draft.value ?? pristine,
    open,
    edit(guard: AppGuard | null, fields: GuardDraft) {
      open(guard);
      draft.set(hashKey([fields]) === hashKey([draftOf(guard)]) ? null : { guard, fields });
    },
    close() {
      setPristine(null);
      draft.reset();
    },
    /** Lưu xong; `sent` là form lúc bấm Lưu. Gõ thêm trong lúc chờ → form còn mở với phần mới. */
    saved(sent: OpenForm) {
      setPristine(null);
      draft.saved(sent);
    },
  };
}

/** Danh sách guard cấp app và form thêm / sửa (mỗi lúc một form). */
function AppGuards({ guards }: { guards: readonly AppGuard[] }) {
  const { t } = useTranslation('f12');
  const update = useGuardUpdate();
  const { form, open, edit, close, saved } = useGuardForm();
  const [ask, setAsk] = useState<{ kind: 'toggle' | 'remove'; guard: AppGuard } | null>(null);
  const op = (o: GuardOp) => update.mutate(o);
  // `mutateAsync`: rời danh mục lúc đang lưu thì bản nháp vẫn được bỏ khi lưu xong.
  const save = (sent: OpenForm, next: AppGuard) =>
    void update.mutateAsync(sent.guard ? { type: 'edit', shown: sent.guard, guard: next } : { type: 'add', guard: next }).then((r) => r === 'saved' && saved(sent), () => undefined);
  const formFor = (f: OpenForm) => (
    <GuardForm
      guard={f.guard}
      names={guards.map((g) => g.name).filter((n) => n !== f.guard?.name)}
      fields={f.fields}
      onFields={(fields) => edit(f.guard, fields)}
      saving={update.isPending}
      onSave={(next) => save(f, next)}
      onCancel={close}
    />
  );
  return (
    <>
      {guards.length === 0 && <p>{t('security.guards.empty')}</p>}
      <ol className="st-guards" aria-label={t('security.guards.listLabel')}>
        {guards.map((g, i) => (
          <GuardItem key={g.name} guard={g} first={i === 0} last={i === guards.length - 1} busy={update.isPending || form !== null} onOp={op} onEdit={() => open(g)} onConfirm={(kind) => setAsk({ kind, guard: g })} />
        ))}
      </ol>
      {form !== null ? (
        formFor(form)
      ) : (
        <div className="st-actions">
          <button type="button" className="sh-btn" disabled={update.isPending || guards.length >= GUARDS_MAX} onClick={() => open(null)}>
            {t('security.guards.add')}
          </button>
        </div>
      )}
      {guards.length >= GUARDS_MAX && <p className="st-hint">{t('security.guards.full', { max: GUARDS_MAX })}</p>}
      <p className="st-status" role="status">
        {update.isPending ? t('common:status.loading') : update.data === 'saved' ? t('security.guards.saved') : ''}
      </p>
      {(update.isError || update.data === 'stale') && (
        <p className="st-error" role="alert">
          {update.isError ? t('settings.saveError', { code: toApiError(update.error).code }) : t('security.guards.stale')}
        </p>
      )}
      <LoosenConfirm ask={ask} onClose={() => setAsk(null)} onOp={op} />
    </>
  );
}

/** Guard khai trong `.aidev/guards.yaml` của project đang chọn, chỉ xem. */
function ProjectGuards({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const config = useProjectConfig(projectId);
  if (config.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (config.isError) {
    return (
      <p className="st-error" role="alert">
        {t('security.guards.project.error', { code: toApiError(config.error).code })}
      </p>
    );
  }
  const spawn = config.data.guards.items.filter((g) => g.mode === 'spawn').map((g) => g.name);
  return (
    <>
      <p className="st-hint">{t('security.guards.project.hint')}</p>
      <ProjectGuardList guards={config.data.guards} />
      {spawn.length > 0 && <p className="st-warn">{t('security.guards.project.spawn', { names: spawn.join(', ') })}</p>}
    </>
  );
}

export function GuardSection({ guards }: { guards: readonly AppGuard[] }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const projects = useProjects();
  const [picked, setPicked] = useState('');
  const items = projects.data?.items.map((i) => i.project) ?? [];
  // Project vừa bị gỡ khỏi app → coi như chưa chọn.
  const projectId = items.some((p) => p.id === picked) ? picked : null;
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('security.guards.title')}</h3>
      <p className="st-hint">{t('security.guards.intro')}</p>
      <p className="st-hint">{t('security.guards.limits')}</p>
      <AppGuards guards={guards} />
      <h4>{t('security.guards.project.title')}</h4>
      <div className="st-number">
        <label htmlFor={`${id}-project`}>{t('security.guards.project.pick')}</label>
        <select className="sh-input" id={`${id}-project`} value={projectId ?? ''} onChange={(e) => setPicked(e.target.value)}>
          <option value="">{t('security.guards.project.none')}</option>
          {items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {projectId !== null && <ProjectGuards key={projectId} projectId={projectId} />}
      <GuardTester projectId={projectId} guards={guards} />
    </section>
  );
}
