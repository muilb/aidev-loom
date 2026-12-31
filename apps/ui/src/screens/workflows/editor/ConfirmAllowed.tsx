// Khung "Workflow này được phép" ở hộp xác nhận khi Lưu (F05 R12): engine tính từ đúng chữ sẽ lưu. Không đọc được thì khung nói chưa biết.
import { useQuery } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { AllowedBox } from '../ai-draft/AllowedBox.tsx';
import type { WorkflowText } from './yaml-text.ts';

export function ConfirmAllowed({ text }: { text: WorkflowText }) {
  const engine = useEngine();
  const check = useQuery({ ...engineQuery(engine, 'workflow.validate', { yaml: text.yaml, prompts: [...text.prompts] }), staleTime: 0 });
  return check.isPending ? null : <AllowedBox grants={check.data?.grants ?? null} steps={check.data?.steps ?? null} promptFiles={text.prompts.length} />;
}
