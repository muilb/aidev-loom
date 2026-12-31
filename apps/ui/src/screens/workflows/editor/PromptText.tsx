// Tên file prompt và câu nói vì sao file đó chưa dùng được (F05 R6; T-05-30).
import { WORKFLOW_TRUST_LIMITS } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { PromptProblem } from './prompt-files.ts';

export function Path({ path }: { path: string }) {
  return (
    <code>
      <bdi>{visibleName(path)}</bdi>
    </code>
  );
}

export function useProblemText() {
  const { t } = useTranslation('f05');
  return (problem: PromptProblem) => t(`prompts.problem.${problem}`, { kb: WORKFLOW_TRUST_LIMITS.promptBytes / 1024, total: WORKFLOW_TRUST_LIMITS.promptTotalBytes / 1024 });
}
