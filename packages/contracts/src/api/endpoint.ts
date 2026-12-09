// Khai báo một mục của Engine API: cặp schema input / output (02 §11). Mọi object là `.strict()`: key lạ → `invalid_input`.
import { z } from 'zod';
import { IdSchema } from '../common.ts';

export interface Endpoint<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly input: I;
  readonly output: O;
}

export function endpoint<I extends z.ZodType, O extends z.ZodType>(input: I, output: O): Endpoint<I, O> {
  return { input, output };
}

/** Input chỉ có `sessionId`. */
export const SessionRefSchema = z.strictObject({ sessionId: IdSchema });
/** Input chỉ có `projectId`. */
export const ProjectRefSchema = z.strictObject({ projectId: IdSchema });
/** Input rỗng (query không tham số). */
export const EmptyInputSchema = z.strictObject({});
/** Output của command không trả dữ liệu. */
export const OkOutputSchema = z.strictObject({ ok: z.literal(true) });

/** Id provider (`ProviderManifest.id`). */
export const ProviderIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,30}$/);
/** Id model (id thật hoặc alias, 02 §7.2). */
export const ModelIdSchema = z.string().min(1).max(200);
/** Một cặp provider + model trong output (không có `effort`: hiển thị nguyên văn kết quả resolve). */
export const AgentChoiceSchema = z.strictObject({ provider: ProviderIdSchema, model: ModelIdSchema });
export type AgentChoice = z.infer<typeof AgentChoiceSchema>;
