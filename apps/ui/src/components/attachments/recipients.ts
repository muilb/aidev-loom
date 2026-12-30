// Hãng sẽ nhận đính kèm và cách tính token của ảnh (F18 R3, R10).
import { imageTokens, type AgentChoice, type AgentResolution, type Attachment, type ProviderStatus } from '@aidev/contracts';

/**
 * Mọi model có thể nhận đính kèm: model được chọn và model dự phòng của các vai trò nhận yêu cầu. `roles` vắng = engine chưa cho biết vai trò
 * nào nhận, nên tính hết: nêu thừa một hãng còn hơn nêu thiếu.
 */
export function attachmentReceivers(agents: readonly AgentResolution[], roles?: readonly string[]): AgentChoice[] {
  return agents.filter((a) => a.reviewer !== undefined || !roles || roles.includes(a.role)).flatMap((a) => [...(a.selected ? [a.selected] : []), ...a.remaining]);
}

export const receiverIds = (receivers: readonly AgentChoice[]): string[] => [...new Set(receivers.map((r) => r.provider))];

/** Số token lớn nhất trong các model nhận ảnh. `null` = có model chưa có cách tính đã đo, nên không hiện số. */
export function imageEstimate(attachment: Attachment, receivers: readonly AgentChoice[], providers: readonly ProviderStatus[]): number | null {
  if (attachment.kind !== 'image' || receivers.length === 0) return null;
  let most = 0;
  for (const r of receivers) {
    const model = providers.find((p) => p.manifest.id === r.provider)?.models.find((m) => m.alias === r.model || m.id === r.model);
    const rule = model?.capabilities.imageTokens;
    if (!rule) return null;
    most = Math.max(most, imageTokens(rule, attachment.width, attachment.height));
  }
  return most;
}
