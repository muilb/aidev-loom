// File cần xem kỹ trước khi cho chạy code của PR trên máy (F10 R8b, R20; T-10-69): một luật cho màn góp ý, màn nhận việc và chỗ đồng ý chạy `check`.
/** File mà bước cài đặt hoặc kiểm tra sẽ chạy hay lấy lệnh từ đó: khai báo gói, file cấu hình viết bằng code, script, `.github/`, `.husky/`. */
const FLAGGED = [
  /^\.github\//i,
  /(?:^|\/)\.husky\//i,
  /\.config\.[cm]?[jt]s$/i,
  /(?:^|\/)\.[^/]*rc\.[cm]?js$/i,
  /(?:^|\/)\.(?:eslintrc|mocharc)(?:\.(?:json|ya?ml))?$/i,
  /(?:^|\/)\.cargo\/config(?:\.toml)?$/i,
  /\.(?:cmd|bat|ps1|psm1|sh|bash)$/i,
  /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-(?:lock|workspace)\.yaml|\.pnpmfile\.[cm]?js|yarn\.lock|\.npmrc|\.yarnrc(?:\.yml)?|composer\.(?:json|lock)|cargo\.(?:toml|lock)|build\.rs|pyproject\.toml|setup\.(?:py|cfg)|requirements[^/]*\.txt|pipfile|gemfile|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|gradlew|conftest\.py|noxfile\.py|tox\.ini|makefile|justfile|directory\.build\.(?:props|targets)|[^/]+\.(?:cs|fs|vb)proj)$/i,
];

/** `path` dùng dấu `/`, tính từ gốc repo. */
export const isFlaggedFile = (path: string): boolean => FLAGGED.some((re) => re.test(path));
