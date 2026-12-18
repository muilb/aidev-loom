# workflows/

Workflow built-in (YAML) + prompt mẫu (01 §3): `chat` (F04) và `implement` (02 §3.1, workflow mẫu của Phase 2). Prompt của bước `agent` nằm trong `prompts/`, `prompt_file` tương đối với thư mục này (F05 R6). Bản cài đóng `*.yaml` và `prompts/**/*.md` (`apps/desktop/build/electron-builder.yml`).

`implement` đang tạm ẩn khỏi catalog (`HIDDEN_BUILTIN_WORKFLOWS` ở `packages/engine-host/src/workflows.ts`) cho tới khi engine-host nối nguồn đọc `prompt_file`; bật lại bằng cách bỏ tên file khỏi danh sách đó.
