// Phần cấu hình của tab Memory (F12 R3b, F15 R14, R1, R36, R52; T-12-33). Đọc `memory.config({projectId})` ở commit cấu
// hình: mỗi ô hiện giá trị hiệu lực và nguồn (ghi đè trên máy / `.aidev/memory.yaml` / mặc định), đặt hoặc bỏ ghi đè từng ô,
// bỏ mọi ghi đè (`memory: null`). File lõi `CLAUDE.md` / `AGENTS.md` > 8 KB → cảnh báo. Ràng buộc nhóm đọc ở `project.config`.
import { MemoryLevelSchema, type ApiInput, type MemoryConfigOutput, type Project, type TeamConstraints } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { HoldoutEditor, RetrievalEditor } from './MemoryEditors.tsx';
import { MemoryField, SelectEditor } from './MemoryField.tsx';
import { CONSOLIDATE_OPTIONS, coreFileTooLarge, fileHas, memorySource, withCurrent, type MemoryKey } from './memory-config-model.ts';
import { useDraftStore } from '../../shell/drafts.ts';
import { useProjectCommand, useProjectConfig } from './hooks.ts';
import { TeamLocked } from './TeamLocked.tsx';

const MEMORY_FILE = '.aidev/memory.yaml';

function useMemoryConfig(projectId: string) {
  const engine = useEngine();
  const input: ApiInput<'memory.config'> = { projectId };
  return useQuery({ queryKey: ['memory.config', input], queryFn: () => engine.call('memory.config', input), staleTime: 0 });
}

function Fields({ projectId, cfg, team }: { projectId: string; cfg: MemoryConfigOutput; team: TeamConstraints | undefined }) {
  const { t } = useTranslation('f12');
  const e = cfg.effective;
  const common = (field: MemoryKey) => ({ projectId, source: memorySource(cfg, field), fromFile: fileHas(cfg, field) });
  const onOff = (v: string) => t(v === 'on' ? 'projects.memory.on' : 'projects.memory.off');
  const consolidate = (v: string) => (v === 'off' ? t('projects.memory.consolidateOff') : v);
  return (
    <>
      <MemoryField
        {...common('enabled')}
        field="enabled"
        label={t('projects.memory.enabled')}
        shown={onOff(e.enabled ? 'on' : 'off')}
        editor={(save, pending, draftKey) => (
          <SelectEditor draftKey={draftKey} label={t('projects.memory.enabled')} value={e.enabled ? 'on' : 'off'} options={['on', 'off']} format={onOff} pending={pending} onSave={(v) => save(v === 'on')} />
        )}
      />
      <MemoryField
        {...common('level')}
        field="level"
        label={t('projects.memory.level')}
        shown={e.level}
        editor={(save, pending, draftKey) => (
          <SelectEditor draftKey={draftKey} label={t('projects.memory.level')} value={e.level} options={MemoryLevelSchema.options} pending={pending} onSave={(v) => save(MemoryLevelSchema.parse(v))} />
        )}
      />
      <MemoryField
        {...common('retrieval')}
        field="retrieval"
        label={t('projects.memory.strategy')}
        shown={t('projects.memory.strategyValue', { active: e.retrieval.active, shadow: e.retrieval.shadow.join(', ') || '—' })}
        editor={(save, pending, draftKey) => <RetrievalEditor draftKey={draftKey} value={e.retrieval} pending={pending} onSave={save} />}
      />
      <MemoryField
        {...common('consolidate')}
        field="consolidate"
        label={t('projects.memory.consolidator')}
        shown={consolidate(e.consolidate)}
        editor={(save, pending, draftKey) => (
          <SelectEditor draftKey={draftKey} label={t('projects.memory.consolidator')} value={e.consolidate} options={withCurrent(CONSOLIDATE_OPTIONS, e.consolidate)} format={consolidate} pending={pending} onSave={save} />
        )}
      >
        <p className="pj-hint pj-line">{t('projects.memory.consolidatorPhase3')}</p>
        {team && (
          <TeamLocked team={team} item="memoryProposals">
            {t('projects.team.value.memoryProposals')} {t('projects.memory.consolidatorTeamOff')}
          </TeamLocked>
        )}
      </MemoryField>
      <MemoryField
        {...common('holdout')}
        field="holdout"
        label={t('projects.memory.holdout')}
        shown={t('projects.memory.holdoutValue', { n: e.holdout })}
        editor={(save, pending, draftKey) => <HoldoutEditor draftKey={draftKey} value={e.holdout} pending={pending} onSave={save} />}
      >
        <p className="pj-hint pj-line">{t('projects.memory.holdoutPhase2')}</p>
      </MemoryField>
    </>
  );
}

function CoreFiles({ files }: { files: MemoryConfigOutput['coreFiles'] }) {
  const { t, i18n } = useTranslation('f12');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  if (files.length === 0) return <p>{t('projects.memory.coreFilesNone')}</p>;
  return (
    <ul className="pj-list">
      {files.map((f) => (
        <li key={f.path}>
          <code>{f.path}</code>{' '}
          {f.bytes === null ? (
            <span className="pj-hint">{t('projects.memory.coreFileNotRegular')}</span>
          ) : coreFileTooLarge(f.bytes) ? (
            <span className="pj-warn" role="note">
              {t('projects.memory.coreFileTooLarge', { n: nf.format(f.bytes) })}
            </span>
          ) : (
            <span>{t('projects.memory.coreFileBytes', { n: nf.format(f.bytes) })}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function ResetAll({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const drafts = useDraftStore();
  const update = useProjectCommand('project.update');
  return (
    <p className="pj-edit">
      <button type="button" disabled={update.isPending} onClick={() => void update.mutateAsync({ projectId, settings: { memory: null } }).then(() => drafts.clear(`projects/${projectId}/memory`), () => undefined)}>
        {t('projects.memory.resetAll')}
      </button>
      {update.isError && (
        <span className="pj-error" role="alert">
          {t('projects.saveError', { code: toApiError(update.error).code })}
        </span>
      )}
    </p>
  );
}

/** Lỗi `memory.config` → một câu; tab vẫn dùng được phần chi phí và nút mở màn Memory. */
function ConfigError({ error }: { error: unknown }) {
  const { t } = useTranslation('f12');
  const { code, reason } = toApiError(error);
  const msg =
    code === 'unsupported'
      ? t('projects.memory.configUnsupported')
      : code === 'not_found'
        ? t(reason === 'config_commit_not_found' ? 'projects.memory.configNoCommit' : 'projects.memory.configNotFound')
        : t('projects.memory.readError', { code });
  return (
    <p className={code === 'unsupported' ? 'pj-hint' : 'pj-error'} role={code === 'unsupported' ? undefined : 'alert'}>
      {msg}
    </p>
  );
}

export function ConfigSection({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const config = useProjectConfig(project.id);
  const q = useMemoryConfig(project.id);
  const team = config.data?.teamConstraints;
  const cfg = q.data;
  return (
    <section aria-labelledby={`${id}-cfg`}>
      <h3 id={`${id}-cfg`}>{t('projects.memory.config')}</h3>
      <p className="pj-hint">{t('projects.memory.configHint', { file: MEMORY_FILE })}</p>
      {q.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : q.isError ? (
        <ConfigError error={q.error} />
      ) : (
        cfg && (
          <>
            {cfg.file.issue !== null && (
              <p className="pj-warn" role="note">
                {t('projects.memory.fileIgnored', { file: MEMORY_FILE, issue: cfg.file.issue })}
              </p>
            )}
            <Fields projectId={project.id} cfg={cfg} team={team} />
            {Object.keys(cfg.project).length > 0 && <ResetAll projectId={project.id} />}
            <h4>{t('projects.memory.coreFiles')}</h4>
            <CoreFiles files={cfg.coreFiles} />
          </>
        )
      )}
      <p className="pj-hint">{t('projects.memory.coreFilesHint')}</p>
      <dl className="pj-dl">
        <dt>{t('projects.memory.wiki')}</dt>
        <dd>{t('projects.memory.phase3')}</dd>
      </dl>
      {config.isError && (
        <p className="pj-error" role="alert">
          {t('projects.memory.teamUnknown', { code: toApiError(config.error).code })}
        </p>
      )}
    </section>
  );
}
