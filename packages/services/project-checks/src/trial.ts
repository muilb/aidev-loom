// Chạy thử bản nháp `checks.yaml` (F08 R15, ADR-020; T-08-29): lệnh chưa được tin cậy nên chỉ chạy khi đủ các điều kiện của ADR, và
// chỉ cho đúng một lần gọi. Không đọc, không ghi trạng thái tin cậy của project (ngoại lệ duy nhất của INV-21).
import {
  type ApiErrorCode, ApiFailure, type ApiInput, type ApiOutput, type CheckRunResult, type DomainEventPayloads, apiError, checkDefs, planChecks,
} from '@aidev/contracts';
import { type ConfigGitPort, readChecks, type TeamProjectRef } from '@aidev/service-config';
import { readDraft } from './draft.ts';
import { runChecks, type SelfTestPort } from './self-test.ts';

type Draft = NonNullable<ApiInput<'project.selfTestChecks'>['draft']>;
export interface TrialDeps {
  port: SelfTestPort;
  config: ConfigGitPort;
  /** Ghi event `checks_draft_tested`: mỗi lần chạy thử một event, kể cả khi bị dừng hay lỗi giữa chừng. */
  record(payload: DomainEventPayloads['checks_draft_tested']): void;
}

const fail = (code: ApiErrorCode, reason: string, message: string) => new ApiFailure(apiError(code, message, { reason }));

export async function trialChecks(
  { port, config, record }: TrialDeps, project: TeamProjectRef & { id: string }, { yaml, confirmedHash, configSha }: Draft, signal: AbortSignal,
): Promise<ApiOutput<'project.selfTestChecks'>> {
  const { draftHash, file } = readDraft(yaml);
  if (draftHash !== confirmedHash) throw fail('conflict', 'draft_changed', 'Bản nháp đã đổi sau khi xác nhận');
  const plan = file && planChecks(file, checkDefs(file).map((d) => d.name));
  if (!plan?.ok || plan.defs.length === 0) throw fail('invalid_input', 'draft_invalid', 'Bản nháp có lỗi hoặc chưa có check nào');
  const now = await readChecks(config, project);
  if (now.configSha !== configSha) throw fail('conflict', 'config_moved', 'Commit cấu hình đã đổi sau khi xác nhận');
  if (now.problem !== 'missing') throw fail('conflict', 'checks_exists', 'Commit cấu hình đã có .aidev/checks.yaml');
  const results: CheckRunResult[] = [];
  try {
    await runChecks(port, project, configSha, plan, signal, results);
  } finally {
    record({ projectId: project.id, configSha, draftHash, results: results.map(({ name, status }) => ({ name, status })) });
  }
  return { headSha: configSha, results };
}
