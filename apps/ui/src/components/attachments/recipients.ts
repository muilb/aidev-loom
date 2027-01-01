// Hãng sẽ nhận đính kèm, model không nhận ảnh, và cách tính token của ảnh (F18 R3, R10, R11).
import { imageTokens, type AgentChoice, type AgentResolution, type Attachment, type ModelInfo, type ProviderStatus } from '@aidev/contracts';

/** Vai trò nhận yêu cầu. `roles` vắng = engine chưa cho biết, nên tính hết: nêu thừa một hãng còn hơn nêu thiếu. */
const receiving = (agents: readonly AgentResolution[], roles?: readonly string[]) => agents.filter((a) => a.reviewer !== undefined || !roles || roles.includes(a.role));

/** Mọi model có thể nhận đính kèm: model được chọn và model dự phòng của các vai trò nhận yêu cầu. */
export function attachmentReceivers(agents: readonly AgentResolution[], roles?: readonly string[]): AgentChoice[] {
  return receiving(agents, roles).flatMap((a) => [...(a.selected ? [a.selected] : []), ...a.remaining]);
}

export const receiverIds = (receivers: readonly AgentChoice[]): string[] => [...new Set(receivers.map((r) => r.provider))];

const modelOf = (choice: AgentChoice, providers: readonly ProviderStatus[]): ModelInfo | undefined =>
  providers.find((p) => p.manifest.id === choice.provider)?.models.find((m) => m.alias === choice.model || m.id === choice.model);

export const refusesImages = (choice: AgentChoice, providers: readonly ProviderStatus[]): boolean => modelOf(choice, providers)?.capabilities.image === false;

/** Vai trò có model **được chọn** không nhận ảnh (R11). Model dự phòng thì engine tự bỏ qua; chưa có thông tin thì cho gửi. */
export function withoutImages(agents: readonly AgentResolution[], providers: readonly ProviderStatus[], roles?: readonly string[]): { role: string; model: string } | null {
  const found = receiving(agents, roles).find((a) => a.selected && refusesImages(a.selected, providers));
  return found?.selected ? { role: found.role, model: found.selected.model } : null;
}

/** Số token lớn nhất trong các model nhận ảnh. `null` = có model chưa có cách tính đã đo, nên không hiện số. */
export function imageEstimate(attachment: Attachment, receivers: readonly AgentChoice[], providers: readonly ProviderStatus[]): number | null {
  if (attachment.kind !== 'image' || receivers.length === 0) return null;
  let most = 0;
  for (const r of receivers) {
    const rule = modelOf(r, providers)?.capabilities.imageTokens;
    if (!rule) return null;
    most = Math.max(most, imageTokens(rule, attachment.width, attachment.height));
  }
  return most;
}

/** Tổng của các ảnh; `null` = không có ảnh, hoặc chưa tính được. */
export function imagesEstimate(attachments: readonly Attachment[], receivers: readonly AgentChoice[], providers: readonly ProviderStatus[]): number | null {
  const each = attachments.flatMap((a) => imageEstimate(a, receivers, providers) ?? []);
  return each.length > 0 ? each.reduce((sum, n) => sum + n, 0) : null;
}
