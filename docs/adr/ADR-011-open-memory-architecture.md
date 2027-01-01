# ADR-011 — Kiến trúc memory mở: tầng, contract, chiến lược thay được, đo chất lượng và chi phí
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
Bản nháp F15 đầu tiên là **một phương án cố định**: FTS + `paths` + `tags`, chấm điểm, chèn tối đa 8 mục / 1 500 token. Với dự án lớn có hai vấn đề:
- Kho tri thức có hàng trăm đến hàng nghìn mục. Trần cứng theo số mục bỏ sót tri thức, còn đổi cách chọn mục thì phải sửa cả spec lẫn code.
- Phần cố định của prompt (chỉ dẫn hệ thống, tool, `CLAUDE.md`) đã lớn: lượt chat nhỏ nhất trong fixture thật là ≈ 7 500 token đầu vào, agent code với đủ tool còn lớn hơn (chưa đo). Đặt cạnh phần đó, 600–1 500 token memory là quá ít để có tác dụng.

Nghiên cứu 2025–2026 không cho thấy phương án nào thắng hẳn:
- Phân tầng theo CoALA: working / episodic / semantic / procedural. Các hệ nhiều tầng: MemoryOS (3 tầng, đẩy lên theo độ "nóng"), H-MEM (4 tầng theo mức trừu tượng).
- "Bộ não thứ 2": ghi chú nguyên tử có liên kết (A-Mem). Vault markdown + git đã chạy thật ở [project-wiki](https://github.com/muilb/project-wiki): MOC, trích dẫn nguồn bắt buộc, snapshot sinh bằng code, lint tất định.
- Coding agent: repo map sinh từ code (Aider), Memory Bank markdown (Cline), `CLAUDE.md` + nạp khi cần (Claude Code).
- Đánh giá: LongMemEval đo truy xuất nhưng ít đo memory cũ và mâu thuẫn. StaleBench cho thấy chỉ số truy xuất có thể xếp sai thứ hạng các chiến lược so với kết quả cuối.

Vì vậy cách chọn đúng là **đo trên dữ liệu của chính dự án**, và kiến trúc phải cho nhiều phương án chạy song song, so sánh được.

## Phương án
1. **Giữ một phương án cố định** (bản nháp đầu), cải tiến dần trong code.
   - Ưu: ít việc nhất.
   - Nhược: mỗi lần thử cách mới phải sửa spec và code; không có dữ liệu để so sánh; trần cứng không hợp dự án lớn.
2. **Dùng một hệ memory có sẵn** (Mem0, Zep/Graphiti, Letta) làm backend.
   - Ưu: nhiều tính năng sẵn.
   - Nhược: gửi dữ liệu project ra dịch vụ hoặc thêm server; tri thức không nằm trong repo, không qua review PR; số liệu so sánh phần lớn do hãng tự báo cáo.
3. **Kiến trúc mở trong `kernel`**: tầng + pipeline có contract cố định, mỗi khâu có nhiều chiến lược built-in; một chiến lược `active`, các chiến lược khác `shadow`; chọn mặc định bằng eval trên dữ liệu thật.
   - Ưu: thử cách mới không phải đổi contract; có số liệu thật để chọn; giữ tri thức trong repo và quy trình duyệt.
   - Nhược: nhiều interface hơn; phải xây eval và đo chi phí từ đầu.

## Quyết định
(Owner duyệt 2026-12-09.) Chọn **phương án 3**. Chi tiết hành vi ở F15.

**Tầng memory** (CoALA, cộng bản đồ code):

| Tầng | Nội dung | Ai ghi |
|---|---|---|
| M0 Lõi | `CLAUDE.md` / `AGENTS.md` | người (aidev không ghi) |
| M1 Làm việc | context của lượt | provider / engine |
| M2 Episodic | session đã chạy: yêu cầu, file, finding, check, kết quả | engine, tự động, chỉ trên máy |
| M3 Semantic | quy ước, quyết định, bẫy, nghiệp vụ, trang mục lục (MOC) | người duyệt (`.aidev/memory/`) |
| M4 Procedural | cách làm (`howto`) | người duyệt (`.aidev/memory/`) |
| M5 Bản đồ code | symbol, module, phụ thuộc | engine, sinh từ code (**sau v1**) |

Memory cá nhân là lớp phủ lên M3 / M4. Vault [project-wiki](https://github.com/muilb/project-wiki) là nguồn chỉ đọc tuỳ chọn.

**Contract** (`kernel`, không import cài đặt cụ thể):
- `MemoryUnit` — đơn vị chung của mọi tầng.
- `MemorySource` — mỗi tầng / nguồn trả về các unit tại một **phiên bản cố định** (tree hash, sha của vault, mốc DB).
- `MemoryIndex` — backend tìm kiếm: `fts`, `paths`, `links` ở v1; `embedding`, `temporal` sau v1.
- `RetrievalStrategy` — chọn unit cho một bước, trả kèm điểm từng tín hiệu và lý do.
- `Packer` — đóng gói theo tầng (bản đồ → tóm tắt → toàn văn) trong trần token.
- `Consolidator` — rút đề xuất từ các episode. **Chỉ tạo đề xuất**, người duyệt.
- `MemoryEval` — đo chất lượng và chi phí của chiến lược trên dataset của project.

**Chiến lược v1:** truy xuất `score@1` (`active`) và `navigate@1` (`shadow`); ghi vào `session_end@1` (mặc định) và `per_step@1` (phần ghi vào được thay bởi ADR-043, đang chờ Owner duyệt). Chiến lược chỉ có **built-in** (đổi bằng code + ADR); không nạp code chiến lược từ repo hay từ ngoài ở v1.

**Ngân sách memory tính theo % context của model**, không theo số mục: `lean` 2 %, `standard` 5 % (mặc định), `deep` 10 % của `ModelInfo.contextTokens`. Đây là điểm xuất phát; eval chốt lại.

**Đổi chiến lược mặc định, mức mặc định, trọng số hoặc mốc vùng** = ADR mới kèm báo cáo eval nêu rõ chất lượng tăng bao nhiêu với chi phí tăng bao nhiêu (giống quy trình ngưỡng Jev, ADR-010).

**Bất biến không đổi theo chiến lược:**
- Agent không ghi được memory nhóm (INV-20); mọi chiến lược ghi vào chỉ tạo đề xuất.
- Jev chỉ chọn trong các mục đã duyệt, không nhận thân mục, không nhận memory cá nhân (F14 R15b).
- Memory nằm trong khung dữ liệu, không phải chỉ dẫn; qua bộ che secret.
- Snapshot ghi chiến lược, phiên bản nguồn và danh sách unit đã chọn; resume dùng lại, không chọn lại (INV-04).
- Chiến lược `shadow` không chèn gì vào prompt, không gọi Jev, không tốn token.
- Mặc định không gửi gì ra ngoài máy (ngoài provider của bước và Jev khi project bật).

## Hệ quả
- `kernel` có thêm 6 interface và một registry chiến lược; `memory_usage` ghi thêm chiến lược, chế độ, tầng, token ước lượng.
- Memory có chi phí riêng đo được (`usage.memory`), hiện trong báo cáo usage (F13 R7).
- Đề xuất memory không còn nằm trong structured output của bước (F06 R7): mặc định là một lần gọi riêng cuối session, bằng model rẻ của vai trò `assistant`.
- Dự án lớn cần budget lớn hơn 2M token/session; trần app và trần cây chỉnh được ở F12 R9.
- Cái mất đi: thiết kế và test nhiều hơn một phương án cố định; số liệu chọn mặc định chỉ có sau vài tuần chạy `shadow`.
- Việc đo cần làm: phần cố định thật của lượt đầu agent Claude (preset `claude_code`, đủ tool, một `CLAUDE.md` mẫu), và chi phí một vòng sửa từ `agent_turns` khi chạy `implement` thật ở Phase 2.

## Nguồn
- [Memory for Autonomous LLM Agents (2603.07670)](https://arxiv.org/html/2603.07670), [Anatomy of Agentic Memory (2602.19320)](https://arxiv.org/html/2602.19320)
- [MemoryOS](https://arxiv.org/html/2506.06326v1), [H-MEM](https://arxiv.org/html/2507.22925v1), [A-Mem](https://arxiv.org/abs/2502.12110)
- [Claude Code memory](https://code.claude.com/docs/en/memory.md), [Aider repo map](https://aider.chat/docs/repomap.html), [Cline Memory Bank](https://docs.cline.bot/features/memory-bank.md)
- [LongMemEval](https://arxiv.org/html/2410.10813v2), [StaleBench](https://arxiv.org/pdf/2611.19752), [Beyond Downstream QA](https://arxiv.org/pdf/2610.22209)
- [project-wiki](https://github.com/muilb/project-wiki): `schema/SCHEMA.md`, `docs/HANDOFF.md`
