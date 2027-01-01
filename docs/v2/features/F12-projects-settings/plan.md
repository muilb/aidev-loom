# F12 — Projects và Settings: plan Phase 1 (Owner duyệt 2026-12-09)

Phase 1 theo F12 §4: R1, R2, R3, R4, R5 (chỉ Claude), R6, R7, R10, R12, R13, R14, R22 (badge thiếu danh tính), R23 (tab
Tổng quan, tab Agent), R24. AC Phase 1: AC-12-01, 04, 06, 08, 09, 10, 30, 31 (một phần), 33 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `adapters/git` | thêm hàm chỉ đọc: `repoRoot(path)`, `hasCommit`, `identity()`, `remoteDefaultBranch('origin')`, `usesLfs`, `hasSubmodules`; fetch branch mặc định một lần (qua khoá repo) |
| `kernel/project/` | `project.register` (kiểm R1, lỗi có lý do + đường dẫn gốc đúng), `update` (tên, branch base, tên biến env cho phép), `remove` (chỉ gỡ khỏi app), `projects.list`, `projects.health` (Phase 1: `identityMissing`); màn tin cậy R2: đọc `.aidev/` ở commit cấu hình, liệt kê lệnh, lưu `commandsHash` (`project.trust`) |
| `kernel/settings/` | `settings.get/update` (khoá `.strict()`, giới hạn giá trị), mặc định: ngôn ngữ theo Windows (vi / ja, khác → vi), theme, nhãn icon, hành vi đóng cửa sổ, trần chat |
| `kernel/agents/` | `resolveAgent(role, ctx)` Phase 1 (02 §7.2: chuỗi ưu tiên, đăng nhập, năng lực; chưa có `readScope`, `team_restricted`, `diversity`); `agents.resolve({projectId})` cho mọi vai trò; `providers.status` (không tốn token, không trả giá trị key); `agent.testModel` (tốn token, UI hỏi xác nhận) |
| `kernel/diagnostics/` | "Xuất gói chẩn đoán" (01 §11): log + phiên bản + cấu hình đã che secret, zip vào thư mục người dùng chọn |
| `apps/ui/src/screens/projects/` | danh sách + badge (R22), thêm project (hộp thoại OS qua `window.aidev.dialog.pickFolder`, màn xác nhận + tin cậy R2), chi tiết tab Tổng quan + Agent (R23), mở đúng tab từ ⚠ / ⚙ (R24) |
| `apps/ui/src/screens/settings/` | Chung (R13: ngôn ngữ đổi ngay, theme, nhãn icon, đóng cửa sổ), Agent (R5, R6, R7), Bảo mật (R10 Mức A, R12 gói chẩn đoán); Jev, Giới hạn: trang "có ở Phase 2" |
| `scripts/i18n-check.ts` | đọc `locales/<lang>/<ns>.json` theo namespace (T-12-11) |
| `docs/glossary.md` | thuật ngữ VI / JA / EN (F12 §8); người dùng tiếng Nhật do Owner chỉ định duyệt trước demo |

## 2. Test
- Engine + git thật trong thư mục tạm: thư mục con của repo (AC-12-01), repo thiếu `user.email` + không `origin` (AC-12-31 phần Phase 1), badge (AC-12-30).
- `settings.update` key lạ → `invalid_input` (AC-12-04).
- `providers.status` với env có key giả: output và log không chứa giá trị (AC-12-06).
- `agents.resolve` = snapshot của session mới (AC-12-08); provider giả `write: false` không vào ô implementer (AC-12-10).
- UI: đổi 日本語 ngay (AC-12-09) + i18n-check theo namespace; "Kiểm tra model" hỏi xác nhận, huỷ → không gọi (AC-12-33).

## 3. Rủi ro
- Ngôn ngữ mặc định theo Windows: lấy từ main (`app.getPreferredSystemLanguages()`) truyền cho engine lúc khởi động; test giả lập cả `ja-JP`, `vi-VN`, `en-US`.
- Gói chẩn đoán có thể lộ secret → chạy qua `redactSecrets` + test với key giả.

## Phase 2 — plan (draft, chờ Owner duyệt)

### 1. AC Phase 2 và phạm vi
Rule Phase 2 theo F12 §4: R2b, R2c, R3b–R3d, R6b, R6c, R8, R9, R11, R14b, R15–R21 và các tab còn lại của R23 (Checks,
Workflows, Memory, Bảo mật, Ràng buộc nhóm, Repo lớn). AC Phase 2 (25): AC-12-02, 03, 05, 07, 11–21, 23–29, 31 (đủ), 32,
34 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)).

Phiên spec chia lại nhóm "Phase 2–3" theo kế hoạch Phase 2 Q5. F12 §4 không có rule Phase 3 nào, nên chỉ một AC dời
sang Phase 3:

| AC | Phase | Lý do |
|---|---|---|
| AC-12-22 | 3 | Cần step type `review` (bước `review` dùng `role: tester` → lỗi validate 02 §3.8 quy tắc 8). Step `review` thuộc F07 (Phase 3); Phase 2 chỉ đăng ký `agent`, `check`, `policy`, `approval`, `input`, `git.commit`, `git.pr`, `decide` (kế hoạch §5), nên workflow có `uses: review` lỗi ở quy tắc 2 trước khi tới quy tắc 8 |
| còn lại | 2 | Rule nguồn ở Phase 2; phần phụ thuộc thuộc Phase 2 của spec khác (F06 Codex, guard script; F08 check; F10 fetch, dọn; F13 R9; F14 nền tảng, Decider) |

AC-12-03 và AC-12-19 nói tới reviewer trong session. Phase 2 kiểm bằng workflow thử có bước `agent` `profile: read-only`,
`role: reviewer` (quy tắc 8 không cấm; contracts nhận `role` là chuỗi), xem câu hỏi Q2.

Một số phần engine đã có từ Phase 1: giới hạn `maxParallel` / `maxPerProject` (test AC-12-05 ở `contracts` và
`kernel`), `settings_changed` khi đổi `security.readScope` (test AC-12-11 phần engine), chờ khi `rate_limited` + event
`agent_rate_limited` (F06 R5), `providers.status` có `turns.waiting`, `rateLimited24h`, `project.trustInfo` có trường
`diff`, lỗi `trust_required` có `TrustDiff`. Phase 2 nối phần còn thiếu và làm UI.

### 2. Module chạm tới

Tên package theo ADR-013 (sau PR tách G2).

| Module | Việc |
|---|---|
| `packages/services/project` (`@aidev/service-project`) | Cấu hình project Phase 2 trong `projects.settings_json`: namespace `<user>` (R3c), `sparse` (R3d), `readScope` / `readAllow` (R15), `allowUnscopedProviders` (R16), ghi đè chuỗi agent theo vai trò (R6b), `decisions`, `decisions.shadow`, gợi ý workflow (R19); `projects.health` Phase 2 (R22, gộp kết quả của `service-config`); cổng tạo session theo project (port của lõi, dùng `service-config`) |
| `packages/services/config` (`@aidev/service-config`, mới theo ADR-014, mức 2, khung do T-06-44 của luồng N-b tạo, PR #148) | Đọc `.aidev/` ở commit cấu hình: tin cậy lại INV-21 (R2b): so `commandsHash` mỗi lần đọc commit cấu hình, `diff` + `git log -1`, event `trust_required` / `trust_granted`; ràng buộc nhóm `.aidev/project.yaml` (R2c, 02 §12.1): đọc ở `origin/<base>` và commit cấu hình, áp hợp, `requires` semver, nguồn từng mục; `.aidev/guards.yaml` (hợp với bản nhóm) và `.aidev/roles.yaml`, cờ "chưa commit". Đọc git qua port do `engine-host` nối; `checks.yaml` / `policy.yaml` của F08 và plugin snapshot của F06 cũng ở đây (PR #148) |
| `packages/services/agents` (`@aidev/service-agents`) | `role.save / role.remove`, `roles.list` (R6c); `resolveAgent` Phase 2 phần F12: tầng project (R6b), vai trò tuỳ chỉnh theo `base`, `diversity` / `onUnavailable`, `team_restricted` (02 §7.2); Codex trong chuỗi reviewer (AC-12-18). Ràng buộc nhóm và ghi đè của project lấy qua port do `engine-host` nối (ADR-013 §3: `service-agents` chỉ được phụ thuộc `service-settings`) |
| `packages/services/settings` (`@aidev/service-settings`) | Nhóm `decisions` (R18), nhóm `budget` sửa được (R9), guard cấp app `security.guards` (R17), vai trò tuỳ chỉnh cấp app (lưu, `service-agents` kiểm) |
| `packages/kernel` (lõi) | Cổng tạo session theo project (port `ProjectGate`) trong `session.create`; budget workflow so với trần đang đặt (`RuntimeSettings`); hàng FIFO theo provider `maxConcurrent` cho lượt agent (02 §5); snapshot ràng buộc nhóm đã áp và định nghĩa vai trò tuỳ chỉnh (02 §3.10); chạy thử chuỗi guard không cần session ("Thử guard"). Decider đọc `decisions.shadow` ở `service-decisions` (T-14-05, ADR-014) |
| `packages/engine-host` | Nối port mới (`ProjectGate`, cấu hình project cho `service-agents`, cài đặt Jev cho decision provider); đăng ký handler mới |
| `apps/ui/src/screens/projects/` | Tab Tổng quan Phase 2 (tin cậy lại có diff, namespace, badge Phase 2), Ràng buộc nhóm, Agent (ghi đè, vai trò project, Jev theo project), Bảo mật, Checks, Workflows, Repo lớn, Memory |
| `apps/ui/src/screens/settings/` | Agent Phase 2 (Codex, `diversity`, `onUnavailable`, vai trò tuỳ chỉnh, chú thích "project X đang ghi đè"), Giới hạn (R8, R9), Bảo mật Phase 2 (R11, R15, R17), Jev (R18, R20, R21), Chung › Dọn dữ liệu (R14b) |
| `apps/ui/src/locales/{vi,ja}/f12.json` | Chuỗi mới; thuật ngữ mới thêm vào `docs/glossary.md` trong cùng PR (kế hoạch §7) |
| `apps/desktop/e2e/` | E2E tin cậy lại và ràng buộc nhóm trên bản đóng gói (làn 2) |

Không chạm `steps/*`, `adapters/*`, `providers/*`: phần đó thuộc plan F06, F08, F10, F14.

### 3. Interface mới (rút gọn)
```ts
// service-project: phần đọc của cấu hình project (ghi bằng project.update, merge-patch)
interface ProjectSettingsV2 {
  namespace: string | null;            // slug ≤ 20 ký tự (F10 R1); null = tự xác định
  sparse: string[] | null;             // cone mode (F10 R1d)
  readScope: 'worktree' | 'unrestricted' | null;   // null = theo app
  readAllow: string[];
  allowUnscopedProviders: boolean;
  agents: { roles: Partial<Record<string, RoleAssignment>> };   // ghi đè theo vai trò (R6b)
  decisions: 'on' | 'off'; decisionsShadow: boolean; suggestWorkflow?: boolean;   // R19; vắng = tắt. Khoá cũ `workflowSuggest` không còn tác dụng (F02 R10e)
}
// service-config: ràng buộc nhóm đã hợp (ADR-014)
interface TeamConstraints {
  requires: { range: string; satisfied: boolean } | null;
  restrict: { decisions?: 'deny'; providers?: string[]; minReadScope?: 'worktree';
              allowUnscopedProviders?: false; memoryProposals?: 'deny' };
  source: Record<string, 'team' | 'local' | 'both'>;   // nguồn từng mục, tab Ràng buộc nhóm
  teamConfigSha: string | null;
}

// lõi: port do engine-host nối bằng service-project (dùng service-config)
interface ProjectGate {
  // trust_required (needs_retrust), untrusted + bước check, requires không thoả, loại ràng buộc major không hỗ trợ,
  // thiếu danh tính + bước ghi file (F02 R7) → ApiFailure; null = cho tạo
  // async vì cổng phải đọc git (review #219, Owner chốt 2026-12-18)
  check(projectId: string, workflow: Workflow): Promise<ApiFailure | null>;
}
// lõi, do T-08-12 khai (PR #148), engine-host nối tới `teamConstraints` của service-config (T-12-16)
interface TeamConstraintsPort { constraints(projectId: string): Promise<TeamConstraints>; }   // vào snapshot (02 §3.10)
interface RuntimeSettings { /* Phase 1 */ maxParallel(): number; locale(): Locale;
  budgetCaps(): { session: Budget; chat: Budget }; maxConcurrent(provider: string): number; }

// engine-host (T-12-26, dùng chuỗi guard của lõi): "Thử guard" (R17), không cần session, không ghi event
function dryRunToolGuard(req: { tool: string; input: unknown; projectId?: string }): Promise<{
  layers: { layer: 'profile' | 'sensitive' | 'read_scope' | `guard:${string}`; decision: 'allow' | 'deny' | 'skipped';
            reason?: string; ms: number }[];
  totalMs: number;
}>;

// service-agents: port nhận cấu hình project (engine-host nối, service-agents không import service-project)
interface ProjectAgentConfig {
  roleOverrides(projectId: string): Partial<Record<string, RoleAssignment>>;
  projectRoles(projectId: string): { roles: RoleDefinition[]; uncommitted: boolean; errors: ConfigError[] };
  restrictProviders(projectId: string): string[] | null;
}
```

### 4. Dữ liệu và migration
F12 không cần bảng mới: cấu hình project nằm trong `projects.settings_json`, cài đặt app trong `settings` (02 §10.1).
Số lần 429 trong 24 giờ đọc từ event `agent_rate_limited`. Snapshot ràng buộc nhóm và định nghĩa vai trò tuỳ chỉnh ghi
vào cột JSON có sẵn của `workflow_snapshots`, trừ khi luồng N-b thêm cột trong migration 003; F12 không tạo migration.

### 5. Contract cần ở M0
Luồng N-b làm trong T-12-45 (mục 3, 4, 5 và schema `aidev/project@1`, `.aidev/guards.yaml`, `.aidev/roles.yaml`) và T-12-46
(mục 1, 2, 6 phần F12, 10). Nhóm `decisions` gốc và `decisions.status` do T-14-01 viết, khoá guard cấp app do T-06-15 viết
(PR #148); T-12-46 chỉ thêm phần F12. Mục 7 thuộc T-08-01, mục 8 T-10-01, mục 9 T-13-21. Đã có trong contracts Phase 1: `providers.status` (`turns.waiting`,
`rateLimited24h`), `project.trustInfo.diff`, lỗi `trust_required` + `TrustDiff`, lý do resolve `team_restricted` /
`read_scope`, event `settings_changed`, `trust_required`, `trust_granted`, `data_cleanup`, `PROJECT_TABS`.

Cần thêm:
1. `settings`: nhóm `decisions` (`profile: 'typesafe' | 'aimlapi'`, `keyEnv` mặc định `TYPESAFE_API_KEY`, `model`,
   `timeoutSec` 5–30 mặc định 15, `callsPerSession` mặc định 50); `budget` vào `SettingsPatchSchema` (mặc định ≤ trần;
   chat, session, cây); `security.guards` (mục guard theo 02 §7.3: `name`, `match.tools`, `run` argv, `mode`, `timeout`
   ≤ 10, `enabled`). Payload `settings_changed` chứa giá trị cũ / mới cho `readScope`, `allowUnscopedProviders`, `decisions`.
2. `RoleDefinitionSchema` (01 §3.3) và `role.save / role.remove`, `roles.list({projectId?})` (có ở 02 §11, chưa có
   trong contracts). Output `roles.list` kèm nguồn (`app` / `project`), nhãn "ghi đè", số workflow đang dùng, danh sách
   project đang ghi đè chuỗi của từng vai trò (AC-12-29), lỗi cấu hình `.aidev/roles.yaml`, cờ "chưa commit".
3. `project.update` mở rộng theo `ProjectSettingsV2` (merge-patch, `null` = về theo app); `ProjectSchema` có phần đọc
   tương ứng. `ProjectHealthSchema` thêm `teamConfigDiffers` (badge ⓘ "cấu hình local khác bản nhóm", R22).
4. Query cấu hình `.aidev/` của project (tên đề xuất `project.config({projectId})`): `TeamConstraints`, guard của
   project (đã hợp với bản nhóm), vai trò của project, cờ `uncommitted` theo file. Chưa có ở F12 §6, xem Q3.
5. "Thử guard": `guard.test({projectId?, tool, input})` → kết quả `dryRunToolGuard`. Chưa có ở 02 §11 / F12 §6, xem Q3.
6. `decisions.status`, `decisions.list`, `decision.test` (02 §11, F14 §6; plan F14 khai báo). F12 cần `decisions.status`
   có thêm `keyEnv`, usage theo ngày / tháng và `points[]` (ngưỡng, chế độ `active` / `shadow`, tỉ lệ tự quyết / lên
   người 30 ngày) cho R21, xem Q4.
7. `project.checks`, `project.selfTestChecks` (F08 §6; plan F08 khai báo).
8. Repo lớn (R3d): dung lượng worktree và cache dùng chung, thời gian tạo worktree gần nhất; dọn worktree, liệt kê và xoá
   branch trên remote (F10 R9). Tên do plan F10 chốt.
   Dung lượng (T-12-32): query `project.diskUsage({projectId, refresh?})` → `{state: measuring | ready | failed, measuredAt,
   worktrees: {bytes, files, complete, count} | null, cache: {bytes, files, complete} | null}`. Không làm chậm lúc mở tab:
   query không chờ đo; engine-host giữ kết quả lần đo gần nhất theo project trong bộ nhớ (mất khi tắt engine), chưa có / quá
   5 phút / `refresh` thì bắt đầu một lượt đo nền (mỗi project tối đa một lượt) và trả ngay `measuring` kèm số cũ nếu có; UI
   hiện tab ngay, gọi lại theo chu kỳ khi còn `measuring`, rời tab thì thôi gọi. Lượt đo dùng lại `dirSize` của
   `adapters/git` (đo worktree khi tạo, T-10-04; đo khi dọn worktree, T-10-13), mở rộng thành bản có trần: tối đa 1 000 000
   mục và 20 s mỗi lượt, vượt trần hoặc có thư mục không đọc được → `complete: false` (UI ghi "ít nhất"); không theo symlink /
   junction, gốc đo là symlink thì bỏ. Worktree = `workspace_json` của session thuộc project (như `project.cleanupWorktrees`),
   cache = `<AIDEV_HOME>/cache/<projectId>/` (F08 R1b). Tắt engine thì huỷ lượt đang chạy.
9. Dọn dữ liệu (R14b): xem trước theo loại + dọn (F13 R9). Tên do plan F13 chốt.
10. Danh sách chỉ đọc cho UI: danh sách nhạy cảm built-in (02 §7.3, hiện ở `kernel/guard/sensitive.ts`) và đường dẫn bảo
    vệ mặc định (02 §8): hằng số trong `contracts` hoặc trường của `isolation.status`.

### 6. Số dòng dự kiến thêm vào lõi `kernel`
Khoảng **170 dòng** (ước lượng 130–220, không tính test). Ghi ràng buộc nhóm đã áp và `teamConfigSha` vào snapshot nằm ở
T-08-12 (plan F08, PR #148, cùng chỗ snapshot của T-06-45), không tính lại ở đây; T-12-16 chỉ export
`teamConstraints(projectId)`, T-08-12 đọc qua port lõi `TeamConstraintsPort` do chính T-08-12 khai (không qua `ProjectGate`
của T-12-18, tránh vòng T-12-18 → T-08-05 → T-08-12). Decider đọc `decisions.shadow` tính ở T-14-05 (plan F14), không
tính lại ở đây:

| Việc | Task | Dòng |
|---|---|---|
| Port `ProjectGate`, gọi trong `session.create`, map lỗi | T-12-18 | ~30 |
| Snapshot định nghĩa vai trò tuỳ chỉnh | T-12-47 | ~15 |
| Hàng FIFO theo provider `maxConcurrent`, đếm `waiting` | T-12-24 | ~80 |
| Budget workflow so với trần đang đặt | T-12-25 | ~15 |
| `dryRunToolGuard` (đặt ở `engine-host`, dùng hàm lõi đã export) | T-12-26 | 0 |

Package dịch vụ (ước lượng; trần theo ADR-014, Owner duyệt 2026-12-15): F12 thêm khoảng 180 dòng vào `service-project`
(T-12-14, T-12-23, `projects.health`; trần 1 600) và khoảng 420 dòng vào `service-config` (T-12-15, T-12-16, T-12-17, phần
đọc của T-12-44; trần 1 200, chung với F08 và plugin snapshot của F06);
`service-agents` 301 + khoảng 290 (chưa tính phần F06) → khoảng 60 % trần 1 000 (ADR-014); `service-settings` 170 +
khoảng 200, dưới trần 500.

### 7. Luồng và thứ tự

| Luồng | Task | Lý do |
|---|---|---|
| `N-b` (sóng 0, M0) | T-12-45, T-12-46 | Contract F12 trong `packages/contracts` (§5), mức 2; T-02-05 phụ thuộc T-12-45 |
| `C` (sóng 2a) | T-12-14 … T-12-18, T-12-44 | Kế hoạch §6: tin cậy lại INV-21 phía engine, package `project`; ràng buộc nhóm và `guards.yaml` là loại ràng buộc như `policy.yaml` của F08; cổng tạo session cần check của F08 |
| `A` (sóng 2a) | T-12-24, T-12-25, T-12-26 | Hàng theo provider, budget, chuỗi guard nằm trong lõi (runner, scheduler, guard); guard script là F06 Phase 2 của luồng A |
| `F` (sóng 2b) | T-12-19, T-12-20, T-12-21, T-12-47 | Package `agents`, Codex |
| `E` (sóng 2b) | T-12-22, T-12-23 | Jev: cài đặt, khoá, shadow theo project |
| `U2` (sóng 2b) | T-12-27 … T-12-41 | Màn Projects / Settings Phase 2 |
| `Làn 2` | T-12-42 | E2E trên bản đóng gói sau M2 |

`service-project` chỉ do luồng C sửa (T-12-23 của luồng E sửa phần `decisions` của `service-project` sau khi T-12-14,
T-12-16 merge). `service-config` có hai luồng sửa: luồng C (T-12-15, T-12-16, T-12-17, phần đọc của T-12-44; cùng luồng với T-08-06,
T-08-12 của F08) và luồng A (T-06-26 plugin snapshot, plan F06). Hai bên sửa thư mục con khác nhau
(`src/project/`, `src/guards/` của F12; phần plugin và check của F06, F08), mỗi task mở draft PR làm khoá theo kế hoạch
Phase 2 §10; file chung (`index.ts`, `register*.ts`) chỉ thêm dòng export / đăng ký, xung đột nhỏ giải khi rebase.

### 8. Chiến lược test
- Engine + git thật trong thư mục tạm, remote bare cục bộ (Q8 kế hoạch): đồng đội commit đổi `run` của check lên
  `origin/main`, fetch → `needs_retrust`, `trust_required`, diff có tác giả, tin cậy → `trust_granted` (AC-12-25, INV-21);
  `.aidev/project.yaml` ở `origin/main` với `restrict.decisions: deny`, branch local xoá file → vẫn áp (AC-12-26);
  `requires: ">=99.0"` chỉ chặn project đó (AC-12-27); guard trong `guards.yaml` chưa commit không có hiệu lực (AC-12-13).
- `provider-fake` (429 kèm `retryAfterMs`, độ trễ): 4 session cùng tới bước agent, `maxConcurrent: 2` → không lúc nào quá 2
  lượt; chạy lặp 20 lần (02 §17) (AC-12-24). Provider giả `codex` chưa đăng nhập (AC-12-18).
- `decision-fake` + mock mạng, khoá giả: không lần kiểm trạng thái nào tốn token, 401 → "khoá sai" (AC-12-14); khoá không
  có trong DB, log, gói chẩn đoán, env process agent, quét nguyên văn / hex / base64 (AC-12-17); shadow (AC-12-16).
- Snapshot: đổi reviewer mặc định, sửa chuỗi vai trò tuỳ chỉnh khi session đang chạy → session cũ theo snapshot (AC-12-03,
  AC-12-23), dùng workflow thử có bước `agent` `role: reviewer` / `role: tester`.
- UI: Vitest + Testing Library trên engine giả của `apps/ui` (như Phase 1), chạy lại với engine thật ở M2; hộp xác nhận
  (AC-12-11, AC-12-15, `diversity: none`, `allowUnscopedProviders`); i18n-check cho `f12.json`.
- E2E (bản đóng gói, CI `windows-latest`): tin cậy lại và ràng buộc nhóm (T-12-42). Jev thật trên máy Owner gộp vào T-14-14 (PR #148).

### 9. Rủi ro
- Ước lượng chia dòng giữa `service-project` và `service-config` chưa có code. Giảm thiểu: đo `pnpm size` sau T-12-16 và
  T-12-44; chạm 90 % trần của ADR-014 thì trình Owner trước khi viết tiếp.
- Nhiều phụ thuộc chéo (F06, F08, F10, F13, F14, F15, F05): task UI dễ chờ. Giảm thiểu: UI chạy trên engine giả của
  `apps/ui` khi contract M0 đã có (Q6).
- File UI có `guard` / `policy` trong đường dẫn lên mức 2 (`scripts/risk-level/rules.ts`): T-12-30, T-12-38 tính mức 2.
- `RoleAssignmentSchema.chain` là `min(1)`: chuỗi rỗng của vai trò gốc không lưu được, nên phần "chuỗi rỗng" của AC-12-19
  là cảnh báo ở UI trước khi lưu; phần "toàn mục không dùng được" kiểm bằng `agents.resolve` và `session.create`.
- Ước lượng dòng lõi là suy luận chưa có code; hàng theo provider có thể lớn hơn nếu phải xử lý huỷ lượt đang chờ.

### 10. Câu hỏi mở cho Owner
- **Q1 (chia AC):** Chỉ AC-12-22 sang Phase 3 (cần step `review` của F07). Đề xuất: đồng ý.
- **Q2 (AC-12-03, AC-12-19):** "bước review" trong hai AC này hiểu là bước dùng vai trò reviewer; Phase 2 kiểm bằng bước
  `agent` `profile: read-only`, `role: reviewer`. Nếu Owner hiểu là step `review` của F07 thì AC-12-03 sang Phase 3 và
  AC-12-19 thành "Phase 2: một phần AC 19 (cảnh báo ở Settings); Phase 3: AC 19 (đủ)". Đề xuất: giữ ở Phase 2.
- **Q3 (API ngoài spec):** F12 §6 và 02 §11 chưa có query cấu hình `.aidev/` của project (tab Ràng buộc nhóm, guard /
  vai trò project, cờ "chưa commit") và lệnh "Thử guard". Đề xuất: thêm `project.config({projectId})` và
  `guard.test({projectId?, tool, input})` vào F12 §6 và 02 §11 (PR spec riêng, mức 2) trước M0.
- **Q4 (R21):** Tỉ lệ tự quyết / lên người 30 ngày của từng điểm built-in chưa có API. Đề xuất: thêm `points[]` vào
  output `decisions.status` (plan F14 chốt cùng).
- **Q5 (trần `service-project`, đã đóng):** Owner chọn tách 4 package dịch vụ (2026-12-15, ADR-014): phần đọc `.aidev/` và
  tin cậy lại sang `service-config`.
- **Q6 (thứ tự UI):** Task U2 ghi phụ thuộc vào task engine (như Phase 1). Có cho U2 bắt đầu trên engine giả ngay khi
  M0 xong (như U1) để chạy song song không? Đề xuất: có, giữ phụ thuộc engine cho bước chuyển draft sang Ready for review.
- **Q7 (nhãn vai trò, đã đóng 24/12):** F12 R6c ghi nhãn VI/JA, 01 §3.3 ghi `label: string`. Chốt: `label: string | {vi?, ja?}` (ít nhất một ô, Owner 24/12: "Chỉ cần một trong hai ô")
  (`RoleLabelSchema`) cho cả cấp app và `.aidev/roles.yaml`; chuỗi cũ vẫn hợp lệ; hiện qua `roleLabelText` (thiếu `ja` → `vi`).
- **Q8 (tab Memory, R3b):** Nguồn `wiki` và consolidator thuộc Phase 3 của F15 (R6, ghi vào). Đề xuất: Phase 2 tab Memory
  hiện bật / tắt, mức, chiến lược, holdout, chi phí 30 ngày, cảnh báo `CLAUDE.md` / `AGENTS.md` > 8 KB; hai mục kia ghi
  "có ở Phase 3".
- **Q9 (R3, biến env cho phép):** R3 thuộc Phase 1 nhưng `project.update` trong contracts chưa có trường biến env cho
  phép. Đề xuất: thêm vào `ProjectSettingsV2` và T-12-14, hiện ở tab Tổng quan (T-12-27).

## Phase 3 — giao diện theo issue #447 (draft, chờ Owner duyệt)

Thứ tự, component dùng chung, test và rủi ro: [plan F16, phần Phase 3](../F16-app-shell/plan.md#phase-3--giao-diện-theo-issue-447-draft-chờ-owner-duyệt). Phần riêng của F12:

- **E1 (T-12-52), AC-12-43 phần đổi tab / đổi màn — giữ bản nháp (R25).** Hiện mỗi nhóm "Lưu" giữ bản nháp trong `useState`, mà tab
  của Projects (Radix `Tabs`, không `forceMount`) và nhóm của Settings (render có điều kiện) bị unmount khi đổi, nên bản nháp mất.
  E1 thêm `draftStore` / `useDraft` (`apps/ui/src/shell/drafts.ts`) và chuyển các nhóm sang dùng nó; tab có bản nháp mang dấu
  "chưa lưu" qua `useDraftsIn`. Bản nháp chỉ ở bộ nhớ cửa sổ. Nếu vượt 400 dòng: E1a (store + Settings), E1b (Projects).
- **F (T-12-53), AC-12-44, 45; AC-12-40 — Settings › Agent.**
  - `RoleChainEditor`: "Về mặc định" (`onSave(null)`) đổi thành "Điền lại mặc định": điền `agentDefaults` vào bản nháp, chưa gửi
    command. Lưu khi chuỗi trùng mặc định → `save(role, null)` như cũ; đã sửa tiếp → lưu như lần sửa thường. Hoàn tác → về chuỗi
    đã lưu. Dùng `useDraft` của E1 nếu E1 đã vào; chưa thì giữ `useState` hiện có.
  - Bảng vai trò hiện trạng thái mọi dòng bằng `rowStatus`; `read_scope` dùng màu cảnh báo, trạng thái không dùng được khác dùng
    màu lỗi. `ProviderList`: provider đã đăng nhập mà `rowStatus` ra `read_scope` → thêm dòng lý do và chỗ bật theo project.
  - Sửa test AC-12-40 ở `apps/ui/test/f12-settings-agent.test.tsx` theo hành vi mới. Test của contracts và `service-settings`
    cho AC-12-40 (patch `null`) không đổi.
- Không đổi contracts hay `service-settings`.
