// Báo tool call agent đã chạy xong cho cổng đo của engine-host (F15 R31, T-15-12). Chỉ để đo: không đổi gì của lượt.
import type { AgentEvent } from '@aidev/contracts';
import type { KernelRuntime, ProjectInfo } from '../session/runtime.ts';

/**
 * Bộ ghép `tool_call` với `tool_result` của một lượt. Chỉ báo lần chạy không lỗi; lần bị guard chặn chỉ có `tool_blocked` nên
 * không tới đây. Cổng ném lỗi → ghi log, lượt chạy tiếp.
 */
export function toolReporter(d: { rt: KernelRuntime; project: ProjectInfo | null; sessionId: string; stepRun: { id: string } }): (e: AgentEvent) => void {
  const { rt, project } = d;
  if (!rt.onToolDone || !project) return () => {};
  const calls = new Map<string, { name: string; input: unknown }>();
  return (e) => {
    if (e.type === 'tool_call') calls.set(e.id, { name: e.name, input: e.input });
    if (e.type !== 'tool_result') return;
    const call = calls.get(e.id);
    calls.delete(e.id);
    if (!call || !e.ok) return;
    try {
      rt.onToolDone?.({ sessionId: d.sessionId, stepRunId: d.stepRun.id, projectId: project.id }, { tool: call.name, input: call.input, cwd: project.path, summary: e.summary });
    } catch (err) {
      rt.onError?.(err);
    }
  };
}
