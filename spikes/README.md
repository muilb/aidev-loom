# spikes/

Code thử nghiệm của các spike Phase 0 (01 §9). Mỗi spike một package workspace `spikes/sN-<slug>/`
(`@aidev/spike-sN`, private). Không phải code sản phẩm: không được import từ `packages/` hay `apps/` vào đây ngược lại,
và không chịu quy tắc dependency-cruiser (được import SDK vendor trực tiếp để đo). Kết luận nằm ở `docs/spikes/`,
quyết định ở `docs/adr/`.

`spikes/s1-electron-packaging` (S1, S8) đã xoá sau khi chuyển sang `apps/desktop` (T-16-01); bản cuối ở commit `1f8302d`.
