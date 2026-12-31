// Ô ghép project với trạm ở tab Tổng quan (F17 R3, F12 R23; T-17-22): gợi ý project cùng địa chỉ repo, chỉ ghép khi người dùng
// bấm; trạm chưa có thì tạo mới lúc ghép. Chưa ghép thì không gửi gì về project này.
import { ProjectKeySchema, StationNameSchema, type ApiOutput, type Project } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { HeldWarning } from '../board/HeldWarning.tsx';
import { useBoardEvents, useBoardStatus } from '../board/useBoard.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useStationCommand, useStationError } from '../settings/useStation.ts';
import { Card, Field } from './Card.tsx';
import { compareRepo } from './repo-key.ts';

type StationProjects = ApiOutput<'board.projects'>;
type StationProject = StationProjects['items'][number];
/** Lựa chọn "Tạo project mới"; id trên trạm không trùng được. */
const NEW = 'new';
const suggestKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 10);

function Linked({ projectId, target, online }: { projectId: string; target: StationProject; online: boolean }) {
  const { t } = useTranslation('f17');
  const [open, setOpen] = useState(false);
  const link = useStationCommand('board.linkProject');
  const errorText = useStationError();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        link.reset();
        setOpen(next);
      }}
    >
      <p>{t('link.linked', { name: visibleName(target.name), key: target.key })}</p>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={!online}>
          {t('link.unlink')}
        </button>
      </Dialog.Trigger>
      <DialogFrame
        title={t('link.unlinkTitle', { name: visibleName(target.name) })}
        description={t('link.unlinkText')}
        cancel={t('station.leave.cancel')}
        submit={t('link.unlink')}
        blocked={link.isPending}
        error={link.isError ? errorText(link.error) : undefined}
        onSubmit={() => void link.mutateAsync({ projectId, target: null }).then(() => setOpen(false), () => undefined)}
      >
        <HeldWarning projectIds={[projectId]} action="unlink" className="pj-warn" />
        <p>{t('link.unlinkKeep')}</p>
      </DialogFrame>
    </Dialog.Root>
  );
}

function LinkForm({ project, data, online }: { project: Project; data: StationProjects; online: boolean }) {
  const { t } = useTranslation('f17');
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const [key, setKey] = useState(() => suggestKey(project.name));
  const [name, setName] = useState(project.name);
  const [tried, setTried] = useState(false);
  const link = useStationCommand('board.linkProject');
  const errorText = useStationError();
  const qc = useQueryClient();
  // Chưa chọn thì theo gợi ý; không có gợi ý thì người dùng tự chọn, không điền thay.
  // Project đã chọn có thể vừa bị xoá trên trạm.
  const kept = picked === NEW || data.items.some((p) => p.id === picked) ? picked : null;
  const choice = kept ?? data.suggestedId ?? (data.items.length === 0 ? NEW : '');
  const chosen = data.items.find((p) => p.id === choice);
  // Gợi ý của engine đã so địa chỉ rồi.
  const repo = chosen && choice !== data.suggestedId ? compareRepo(project.remote, chosen.repoUrl) : 'same';
  const newKey = ProjectKeySchema.safeParse(key.trim().toUpperCase());
  const newName = StationNameSchema.safeParse(name.trim());
  const target = choice === NEW ? (newKey.success && newName.success ? { newKey: newKey.data, name: newName.data } : null) : choice === '' ? null : { stationProjectId: choice };
  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!target || !online || link.isPending) return;
    link.mutate({ projectId: project.id, target }, {
      onError: (error) => {
        // Danh sách đang hiện đã cũ.
        if (toApiError(error).reason === 'station_project_not_found') void qc.invalidateQueries({ queryKey: ['board.projects'] });
      },
    });
  }
  const text = (field: 'key' | 'name', value: string, valid: boolean, onChange: (v: string) => void) => (
    <Field label={t(`link.${field}`)} htmlFor={`${id}-${field}`}>
      <input id={`${id}-${field}`} className="sh-input" type="text" value={value} aria-invalid={tried && !valid} aria-describedby={`${id}-${field}-hint`} onChange={(e) => onChange(e.target.value)} />
      <p id={`${id}-${field}-hint`} className={tried && !valid ? 'pj-error' : 'sh-hint'}>
        {t(`link.${field}Hint`)}
      </p>
    </Field>
  );
  return (
    <form className="pj-form" noValidate onSubmit={submit}>
      <Field label={t('link.target')} htmlFor={`${id}-target`}>
        <select id={`${id}-target`} className="sh-input" value={choice} aria-describedby={`${id}-note`} onChange={(e) => setPicked(e.target.value)}>
          {choice === '' && <option value="">{t('link.choose')}</option>}
          {data.items.map((p) => (
            <option key={p.id} value={p.id}>
              {t('link.option', { name: visibleName(p.name), key: p.key, repo: p.repoUrl === null ? t('link.noRepo') : visibleName(p.repoUrl) })}
            </option>
          ))}
          <option value={NEW}>{t('link.create')}</option>
        </select>
        <p id={`${id}-note`} className="sh-hint">
          {t(choice !== '' && choice === data.suggestedId ? 'link.suggested' : 'link.notYet')}
        </p>
      </Field>
      {choice === NEW && text('key', key, newKey.success, setKey)}
      {choice === NEW && text('name', name, newName.success, setName)}
      {link.isError && (
        <p className="pj-error" role="alert">
          {errorText(link.error)}
        </p>
      )}
      {repo !== 'same' && (
        <p id={`${id}-repo`} className="pj-warn" role="status">
          {t(`link.repo.${repo}`, { station: visibleName(chosen?.repoUrl ?? ''), local: visibleName(project.remote ?? '') })}
        </p>
      )}
      <button type="submit" className="sh-btn" aria-describedby={repo === 'same' ? undefined : `${id}-repo`} disabled={!online || choice === '' || link.isPending}>
        {t(choice === NEW ? 'link.createAndLink' : 'link.link')}
      </button>
    </form>
  );
}

function LinkBody({ project, online }: { project: Project; online: boolean }) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const errorText = useStationError();
  const input = { projectId: project.id };
  const q = useQuery({ queryKey: ['board.projects', input], queryFn: () => engine.call('board.projects', input), staleTime: 0 });
  // Lần đọc trước hỏng vì mất nối: nối lại thì đọc lại.
  useEffect(() => {
    if (online && q.isError) void q.refetch();
  }, [online]);
  // Đổi màn thì ô này vẫn còn: quay lại thì đọc lại, để thấy project người khác vừa tạo trên trạm.
  const active = useShell().activeScreen === 'projects';
  const wasActive = useRef(active);
  const qc = useQueryClient();
  useEffect(() => {
    // Giữ lần đọc đang chạy, nhưng nó có thể bắt đầu trước khi project kia được tạo, nên còn đọc thêm một lần.
    if (active && !wasActive.current) void reread(qc, ['board.projects', { projectId: project.id }]);
    wasActive.current = active;
  }, [active, qc, project.id]);
  if (q.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (q.isError) return <p className="pj-error">{errorText(q.error)}</p>;
  const linked = q.data.items.find((p) => p.id === q.data.linkedId);
  return (
    <>
      {!online && <p className="pj-warn">{t('link.offline')}</p>}
      {linked ? <Linked projectId={project.id} target={linked} online={online} /> : <LinkForm project={project} data={q.data} online={online} />}
    </>
  );
}

export function StationLink({ project }: { project: Project }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  useBoardEvents();
  const status = useBoardStatus();
  const errorText = useStationError();
  const connection = status.data?.connection;
  return (
    <Card
      title={t('link.title')}
      actions={
        connection === 'not_joined' && (
          <button type="button" className="sh-btn" onClick={() => navigate('settings', 'station')}>
            {t('guide.openSettings')}
          </button>
        )
      }
    >
      {connection === undefined ? (
        <p role="status">{status.isError ? errorText(status.error) : t('common:status.loading')}</p>
      ) : connection === 'not_joined' ? (
        <p className="sh-hint">{t('link.notJoined')}</p>
      ) : (
        <LinkBody project={project} online={connection === 'online'} />
      )}
    </Card>
  );
}
