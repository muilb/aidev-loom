// Gợi ý workflow bằng Jev ở hộp Session mới (F02 R10, R10b–R10e; T-02-18): khi nào hỏi, trần mỗi lần mở hộp, và gợi ý đang hiện.
// Kết quả chỉ để hiện: file này không đổi workflow đang chọn. Engine tự kiểm lại điều kiện và giữ trần trong ngày.
import { CHAT_WORKFLOW_ID, DEFAULT_DECISIONS_APP_SETTINGS, MAX_REQUEST_CHARS, WORKFLOW_SUGGEST_LIMITS, type ApiError, type RequestMode, type ProjectSettingsV2, type WorkflowPreview, type WorkflowSuggestOutput, type WorkflowSuggestSkip } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { JEV_HOSTS } from '../../screens/settings/jev-model.ts';
import type { FromPr } from './from-pr/useFromPr.ts';
import type { useNewSessionData } from './hooks.ts';

const LIMITS = WORKFLOW_SUGGEST_LIMITS;
/** Ngừng gõ bao lâu thì hỏi (R10). */
export const SUGGEST_DELAY_MS = 800;

/** Lý do engine không gửi cần nói ở dòng báo (R10e). `day_limit` có câu riêng; `chat`, `too_short` thì hộp thoại đã không hỏi. */
const SKIP_LINES = { disabled: 'disabled', shadow: 'shadow', no_key: 'noKey', too_few: 'tooFew', too_many: 'tooMany' } as const satisfies Partial<Record<WorkflowSuggestSkip, string>>;
type SkipLine = (typeof SKIP_LINES)[keyof typeof SKIP_LINES];
const skipLine = (s: WorkflowSuggestSkip | undefined): SkipLine | null => (s !== undefined && s in SKIP_LINES ? SKIP_LINES[s as keyof typeof SKIP_LINES] : null);

/** Những gì nhớ trong một lần mở hộp thoại; sống lâu hơn form, vì màn tin cậy workflow tháo form ra rồi dựng lại. */
export interface SuggestMemory {
  /** Tên của lần mở này: engine huỷ lần đang chờ cùng tên. */
  readonly dialog: string;
  /** Đã gửi tới Jev bao nhiêu lần (theo `sent`). */
  sent: number;
  /** Lời gọi chưa có kết quả, theo nội dung: có thể đã gửi nên vẫn tính vào trần. */
  readonly waiting: Set<string>;
  readonly answers: Map<string, WorkflowSuggestOutput['suggestion']>;
  last?: string;
  dayFull: boolean;
  /** Lần hỏi gần nhất không được gửi, và vì sao; cài đặt của project đổi thì không còn đúng nữa. */
  skipped: { settings: ProjectSettingsV2 | undefined; why: SkipLine } | null;
  /** Project vừa tắt gợi ý ở hộp này. */
  off: string | null;
  offError: ApiError | null;
}

export const newSuggestMemory = (): SuggestMemory => ({ dialog: crypto.randomUUID(), sent: 0, waiting: new Set(), answers: new Map(), dayFull: false, skipped: null, off: null, offError: null });

const longEnough = (request: string): boolean => [...request.replace(/\s+/g, '')].length >= LIMITS.minRequest;

export interface SuggestInput {
  memory: SuggestMemory;
  data: ReturnType<typeof useNewSessionData>;
  pr: FromPr;
  mode: RequestMode;
  request: string;
  /** Yêu cầu điền sẵn lúc mở: chưa sửa thì không hỏi (R10b). */
  prefilled: string;
  preview: WorkflowPreview | undefined;
  creating: boolean;
}

export type SuggestLine = { kind: 'ask' | 'chat' | 'full' | 'dayFull' | 'teamDenied' | SkipLine; host: string; sent: number } | { kind: 'off'; error: ApiError | null };

/**
 * Điều kiện biết được ngay lúc mở hộp, trước khi hỏi (R10e): máy có khoá Jev không, nhóm có cấm Jev không. Cùng hai query với thanh trạng thái
 * (`shell/status/jev.ts`). `waiting` = chưa biết, nên chưa hứa gì và chưa gửi. Đọc lỗi thì để engine tự kiểm lúc hỏi.
 */
function useJevGate(enabled: boolean, projectId: string | null, preview: WorkflowPreview | undefined): { waiting: boolean; why: 'teamDenied' | 'noKey' | null } {
  const engine = useEngine();
  const status = useQuery({
    queryKey: ['decisions.status', {}],
    queryFn: () => engine.call('decisions.status', {}),
    enabled,
    // Lần trước chưa có khoá thì đọc lại (không có khoá thì engine không gọi mạng): người dùng có thể vừa đặt khoá.
    refetchOnMount: (q) => (q.state.data?.key === 'missing' ? 'always' : true),
  });
  const config = useQuery({
    queryKey: ['project.config', { projectId }],
    queryFn: () => engine.call('project.config', { projectId: projectId ?? '' }),
    enabled: enabled && projectId !== null,
  });
  // Xem trước đọc mới hơn nên thắng; chưa tải xong hoặc lỗi thì lấy từ cấu hình project.
  const team = preview?.teamRestrictions ?? config.data?.teamConstraints.restrict;
  if (team?.decisions === 'deny') return { waiting: false, why: 'teamDenied' };
  if (status.data?.key === 'missing') return { waiting: false, why: 'noKey' };
  return { waiting: status.isLoading || (team === undefined && config.isLoading), why: null };
}

export function useWorkflowSuggest({ memory: m, data: d, pr, mode, request, prefilled, preview, creating }: SuggestInput) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [, redraw] = useState(0);
  const changed = () => redraw((n) => n + 1);
  const s = d.project?.settings;
  const projectId = d.project?.id ?? null;
  const isOff = projectId !== null && m.off === projectId;
  const allowed = s?.decisions.mode === 'on' && !s.decisions.shadow && s.suggestWorkflow === true;
  // Chưa biết gửi tới host nào thì chưa nói được, nên cũng chưa gửi (R10e).
  const host = d.settings.data && JEV_HOSTS[(d.settings.data.decisions ?? DEFAULT_DECISIONS_APP_SETTINGS).profile];
  const wanted = allowed && !isOff && mode !== 'none' && !pr.on;
  const gate = useJevGate(wanted, projectId, preview);
  const shown = wanted && host !== undefined && !gate.waiting;
  const isChat = d.workflow?.id === CHAT_WORKFLOW_ID;

  const text = request.trim();
  const edited = text !== prefilled.trim();
  const asking = shown && gate.why === null && !isChat && d.workflow !== undefined && edited && longEnough(request) && request.length <= MAX_REQUEST_CHARS;
  const key = asking ? JSON.stringify([projectId, text]) : null;
  const full = m.sent + m.waiting.size >= LIMITS.perDialog || m.dayFull;
  const due = key !== null && !creating && !full && !m.answers.has(key) && !m.waiting.has(key);
  const workflowId = d.workflow?.id;

  const ask = async (k: string) => {
    m.waiting.add(k);
    m.last = k;
    let out: WorkflowSuggestOutput;
    try {
      out = await engine.call('workflow.suggest', { projectId: projectId ?? '', workflowId: workflowId ?? '', request, dialog: m.dialog });
    } catch {
      // Không biết đã gửi hay chưa → tính là đã gửi.
      out = { suggestion: null, sent: true };
    }
    m.waiting.delete(k);
    if (out.sent) m.sent += 1;
    if (out.skipped === 'day_limit') m.dayFull = true;
    const why = skipLine(out.skipped);
    if (why) m.skipped = { settings: s, why };
    else if (out.sent) m.skipped = null;
    // Bị lần sau thay chỗ thì chưa phải câu trả lời cho nội dung đó.
    if (m.last === k || out.suggestion) m.answers.set(k, out.suggestion);
    // Cửa sổ khác vừa đổi cài đặt.
    if (out.skipped === 'disabled' || out.skipped === 'shadow') void qc.invalidateQueries({ queryKey: ['projects.list'] });
    changed();
  };
  useEffect(() => {
    if (!due || key === null) return;
    const timer = setTimeout(() => void ask(key), SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
  }, [due, key]);

  const answer = key === null ? undefined : m.answers.get(key);
  const target = answer ? d.workflows.find((w) => w.id === answer.workflowId) : undefined;
  const chip = answer && target && target.id !== workflowId ? { id: target.id, title: target.title, probability: answer.probability } : null;

  const turnOff = async () => {
    if (projectId === null) return;
    m.off = projectId;
    m.offError = null;
    changed();
    try {
      await engine.call('project.update', { projectId, settings: { suggestWorkflow: false } });
      await qc.invalidateQueries({ queryKey: ['projects.list'] });
    } catch (e) {
      m.offError = toApiError(e);
      changed();
    }
  };

  const line = ((): SuggestLine | null => {
    if (isOff && !pr.on) return { kind: 'off', error: m.offError };
    if (!shown) return null;
    const why = m.skipped?.settings === s ? m.skipped?.why : undefined;
    const kind = gate.why ?? (m.dayFull ? 'dayFull' : m.sent >= LIMITS.perDialog ? 'full' : why ? why : isChat ? 'chat' : 'ask');
    return { kind, host, sent: m.sent };
  })();
  return { line, chip, turnOff: () => void turnOff() };
}
