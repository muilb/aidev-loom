// Provider registry tối thiểu (01 §3.3, spike S9): đăng ký provider, đọc manifest / model, và TỪ CHỐI gán vai trò
// không khớp năng lực của cả hai tầng (provider + model). Kernel chỉ biết interface `AgentProvider` (01 §3.1):
// không có nhánh theo `id`. `resolveAgent` đầy đủ (đăng nhập, readScope, diversity, team_restricted — 02 §7.2)
// là việc Phase 1; ở đây chỉ phần kiểm năng lực mà mọi bước resolve đều cần.
import {
  ProviderManifestSchema,
  ROLE_REQUIREMENTS,
  type AgentProvider,
  type AgentRef,
  type AgentRole,
  type ModelInfo,
  type ProviderManifest,
} from '@aidev/contracts';

export type CapabilityRejection =
  | 'unknown_provider'
  | 'role_not_supported'
  | 'provider_capability'
  | 'model_not_found'
  | 'model_capability'
  | 'effort_unsupported';

export type CapabilityCheck =
  | { ok: true; provider: ProviderManifest; model: ModelInfo }
  | { ok: false; reason: CapabilityRejection; detail: string };

export interface ProviderRegistry {
  /** Ném lỗi nếu trùng id, manifest sai schema, hoặc manifest tự mâu thuẫn (nhận vai trò mà thiếu năng lực). */
  register(provider: AgentProvider): void;
  get(id: string): AgentProvider | undefined;
  manifests(): ProviderManifest[];
  /** `listModels()` có cache theo provider; lỗi → mảng rỗng (resolve sẽ báo `model_not_found`). */
  models(id: string): Promise<ModelInfo[]>;
  /** Đổi alias → id thật; không thấy → undefined. */
  findModel(id: string, model: string): Promise<ModelInfo | undefined>;
  /** Kiểm một cặp provider + model cho một vai trò gốc (hai tầng năng lực, 01 §3.3). */
  check(role: AgentRole, ref: AgentRef): Promise<CapabilityCheck>;
  /** Như `check` nhưng ném lỗi khi bị từ chối — dùng lúc gán cấu hình. */
  assign(role: AgentRole, ref: AgentRef): Promise<{ provider: ProviderManifest; model: ModelInfo }>;
}

function selfCheck(m: ProviderManifest): void {
  for (const role of m.roles) {
    if (ROLE_REQUIREMENTS[role].providerWrite && !m.capabilities.write) {
      throw new Error(`provider ${m.id}: nhận vai trò ${role} nhưng capabilities.write = false`);
    }
  }
}

function reject(reason: CapabilityRejection, detail: string): CapabilityCheck {
  return { ok: false, reason, detail };
}

export function createProviderRegistry(): ProviderRegistry {
  const providers = new Map<string, AgentProvider>();
  const modelCache = new Map<string, Promise<ModelInfo[]>>();

  const models = (id: string): Promise<ModelInfo[]> => {
    const p = providers.get(id);
    if (!p) return Promise.resolve([]);
    let cached = modelCache.get(id);
    if (!cached) {
      cached = p.listModels().catch(() => {
        modelCache.delete(id);
        return [];
      });
      modelCache.set(id, cached);
    }
    return cached;
  };

  const findModel = async (id: string, model: string) =>
    (await models(id)).find((m) => m.id === model) ?? (await models(id)).find((m) => m.alias === model);

  const check = async (role: AgentRole, ref: AgentRef): Promise<CapabilityCheck> => {
    const p = providers.get(ref.provider);
    if (!p) return reject('unknown_provider', `chưa đăng ký provider ${ref.provider}`);
    const m = p.manifest;
    const req = ROLE_REQUIREMENTS[role];
    if (!m.roles.includes(role)) return reject('role_not_supported', `${m.id} không nhận vai trò ${role}`);
    if (req.providerWrite && !m.capabilities.write) return reject('provider_capability', `${role} cần write`);
    const model = await findModel(m.id, ref.model);
    if (!model) return reject('model_not_found', `${m.id}/${ref.model} không có trong listModels()`);
    if (req.structuredOutput && !model.capabilities.structuredOutput) {
      return reject('model_capability', `${role} cần structuredOutput, ${model.id} không có`);
    }
    if (ref.effort && !model.capabilities.effort.includes(ref.effort)) {
      return reject('effort_unsupported', `${model.id} không hỗ trợ effort ${ref.effort}`);
    }
    return { ok: true, provider: m, model };
  };

  return {
    register(provider) {
      const m = ProviderManifestSchema.parse(provider.manifest);
      if (providers.has(m.id)) throw new Error(`provider ${m.id} đã đăng ký`);
      selfCheck(m);
      providers.set(m.id, provider);
    },
    get: (id) => providers.get(id),
    manifests: () => [...providers.values()].map((p) => p.manifest),
    models,
    findModel,
    check,
    async assign(role, ref) {
      const r = await check(role, ref);
      if (!r.ok) throw new Error(`gán ${ref.provider}/${ref.model} cho ${role} bị từ chối (${r.reason}): ${r.detail}`);
      return { provider: r.provider, model: r.model };
    },
  };
}
