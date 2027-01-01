// Phần cấu hình của tab Memory (F12 R3b, F15 R14, R1, R36, R52; T-12-33). Đọc `memory.config({projectId})` ở commit cấu
// hình: mỗi ô hiện giá trị hiệu lực và nguồn (ghi đè trên máy / `.aidev/memory.yaml` / mặc định); một nút "Lưu" cho cả thẻ
// (T-12-56), bỏ ghi đè từng ô hoặc tất cả (`memory: null`). File lõi `CLAUDE.md` / `AGENTS.md` > 8 KB → cảnh báo. Ràng buộc nhóm đọc ở `project.config`.
import { CONFIG_FILES, MemoryLevelSchema, type ApiInput, type MemoryConfigOutput, type Project, type ProjectConfigOutput } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { SaveBar } from '../../components/SaveBar.tsx';
import { Card } from './Card.tsx';
import { HoldoutEditor, RetrievalEditor } from './MemoryEditors.tsx';
import { configFileView } from './config-file-model.ts';
import { ConfigFileNotes } from './ConfigFileNotes.tsx';
import { MemoryField, SelectEditor } from './MemoryField.tsx';
import { CONSOLIDATE_OPTIONS, coreFileTooLarge, MEMORY_KEYS, withCurrent, type MemoryKey } from './memory-config-model.ts';
import { useProjectConfig } from './hooks.ts';
import { TeamLocked } from './TeamLocked.tsx';
import { useMemoryForm, type MemoryForm } from './useMemoryForm.ts';

function useMemoryConfig(projectId: string) {
  const engine = useEngine();
  const input: ApiInput<'memory.config'> = { projectId };
  return useQuery({ queryKey: ['memory.config', input], queryFn: () => engine.call('memory.config', input), staleTime: 0 });
}

function Fields({ form, cfg, team }: { form: MemoryForm; cfg: MemoryConfigOutput; team: ProjectConfigOutput['teamConstraints'] | undefined }) {
  const { t } = useTranslation('f12');
  const { enabled, level, retrieval, consolidate } = form.fields;
  const row = (field: MemoryKey) => ({ form, cfg, field });
  const onOff = (v: string) => t(v === 'on' ? 'projects.memory.on' : 'projects.memory.off');
  const off = (v: string) => (v === 'off' ? t('projects.memory.consolidateOff') : v);
  return (
    <>
      <MemoryField {...row('enabled')} label={t('projects.memory.enabled')}>
        <SelectEditor draft={enabled} label={t('projects.memory.enabled')} options={['on', 'off']} format={onOff} />
      </MemoryField>
      <MemoryField {...row('level')} label={t('projects.memory.level')}>
        <SelectEditor draft={level} label={t('projects.memory.level')} options={MemoryLevelSchema.options} />
      </MemoryField>
      <MemoryField {...row('retrieval')} label={t('projects.memory.strategy')}>
        <RetrievalEditor draft={retrieval} saved={cfg.effective.retrieval} />
      </MemoryField>
      <MemoryField {...row('holdout')} label={t('projects.memory.holdout')}>
        <HoldoutEditor form={form} />
        <p className="sh-hint">{t('projects.memory.holdoutPhase2')}</p>
      </MemoryField>
      <MemoryField {...row('consolidate')} label={t('projects.memory.consolidator')}>
        <SelectEditor draft={consolidate} label={t('projects.memory.consolidator')} options={withCurrent(CONSOLIDATE_OPTIONS, cfg.effective.consolidate)} format={off} />
        <p className="sh-hint">{t('projects.memory.consolidatorPhase3')}</p>
        {team && (
          <TeamLocked team={team} item="memoryProposals">
            {t('projects.team.value.memoryProposals')} {t('projects.memory.consolidatorTeamOff')}
          </TeamLocked>
        )}
      </MemoryField>
    </>
  );
}

function CoreFilesCard({ files }: { files: MemoryConfigOutput['coreFiles'] }) {
  const { t, i18n } = useTranslation('f12');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  return (
    <Card title={t('projects.memory.coreFiles')}>
      {files.length === 0 ? (
        <p>{t('projects.memory.coreFilesNone')}</p>
      ) : (
        <dl className="pj-rows">
          {files.map((f) => (
            <div key={f.path} className="pj-field">
              <dt>
                <code>{f.path}</code>
              </dt>
              <dd>
                {f.bytes === null ? (
                  <span className="sh-hint">{t('projects.memory.coreFileNotRegular')}</span>
                ) : coreFileTooLarge(f.bytes) ? (
                  <span className="pj-warn" role="note">
                    {t('projects.memory.coreFileTooLarge', { n: nf.format(f.bytes) })}
                  </span>
                ) : (
                  t('projects.memory.coreFileBytes', { n: nf.format(f.bytes) })
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="sh-hint">{t('projects.memory.coreFilesHint')}</p>
    </Card>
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

interface LoadedProps {
  projectId: string;
  cfg: MemoryConfigOutput;
  config: ProjectConfigOutput | undefined;
  /** Mã lỗi khi không đọc được ràng buộc nhóm. */
  teamError: string | null;
}

function ConfigForm({ projectId, cfg, config, teamError }: LoadedProps) {
  const { t } = useTranslation('f12');
  const file = configFileView(config, CONFIG_FILES.memory).path;
  const form = useMemoryForm(projectId, cfg);
  // Lỗi của một khoá đã hiện ở hàng của khoá đó.
  const atField = MEMORY_KEYS.some(form.invalid);
  const resetAll = Object.keys(cfg.project).length > 0 && (
    <button type="button" className="sh-btn" disabled={form.pending} onClick={() => form.resetKey(null)}>
      {t('projects.memory.resetAll')}
    </button>
  );
  return (
    <Card title={t('projects.memory.config')} actions={resetAll}>
      <p className="sh-hint">{t('projects.memory.configHint', { file })}</p>
      <ConfigFileNotes config={config} file={CONFIG_FILES.memory} />
      {cfg.file.issue !== null && (
        <p className="pj-warn" role="note">
          {t('projects.memory.fileIgnored', { file, issue: cfg.file.issue })}
        </p>
      )}
      <form
        className="pj-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          form.save();
        }}
      >
        <Fields form={form} cfg={cfg} team={config?.teamConstraints} />
        <dl className="pj-rows">
          <div className="pj-field">
            <dt>{t('projects.memory.wiki')}</dt>
            <dd>{t('projects.memory.phase3')}</dd>
          </div>
        </dl>
        {teamError !== null && (
          <p className="pj-error" role="alert">
            {t('projects.memory.teamUnknown', { code: teamError })}
          </p>
        )}
        <SaveBar changes={form.changes} saving={form.pending} onUndo={form.undo}>
          {form.error && !atField ? (
            <span className="pj-error">
              {t('projects.saveError', { code: form.error.code })}
            </span>
          ) : form.saved ? (
            <span className="sh-hint">
              {t('projects.savedForNew')}
            </span>
          ) : null}
        </SaveBar>
      </form>
    </Card>
  );
}

/** Hai thẻ: cấu hình memory và cỡ file lõi. */
export function ConfigSection({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const config = useProjectConfig(project.id);
  const q = useMemoryConfig(project.id);
  if (!q.data) {
    return <Card title={t('projects.memory.config')}>{q.isError ? <ConfigError error={q.error} /> : <p role="status">{t('common:status.loading')}</p>}</Card>;
  }
  return (
    <>
      <ConfigForm projectId={project.id} cfg={q.data} config={config.data} teamError={config.isError ? toApiError(config.error).code : null} />
      <CoreFilesCard files={q.data.coreFiles} />
    </>
  );
}
