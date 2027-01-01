// Mốc địa chỉ `origin` của một repo, dùng chung cho mọi lệnh check và lượt agent đang chạy trong repo đó (F10 R2b): đọc khi lượt hay lệnh đầu tiên
// bắt đầu; ai vào sau thì so với mốc trước rồi mới chạy, nên không lấy nhầm thay đổi của người khác làm mốc. Thay đổi tìm được thì báo cho mọi lệnh
// đang chạy. Gọi trong khoá của repo (`git-config-repo.ts`).
import type { OriginState } from '@aidev/adapter-git';
import type { GitConfigEnforceResult } from '@aidev/contracts';

export interface OriginBaseDeps {
  read(): Promise<OriginState>;
  settle(base: OriginState): Promise<{ result: GitConfigEnforceResult | null; state: OriginState }>;
}

export class OriginBase {
  private state: OriginState | null = null;
  /** Mỗi lệnh check đang chạy: các kết quả có thay đổi từ lúc nó bắt đầu. */
  private readonly running = new Set<GitConfigEnforceResult[]>();
  private readonly d: OriginBaseDeps;

  constructor(d: OriginBaseDeps) {
    this.d = d;
  }

  /** Lượt hay lệnh mới bắt đầu. `busy`: đang có lượt agent; không ai chạy thì bỏ mốc cũ. Trả thay đổi vừa tìm được. */
  async join(busy: boolean): Promise<GitConfigEnforceResult | null> {
    if (!busy && this.running.size === 0) this.state = null;
    if (this.state !== null) return this.sync();
    this.state = await this.d.read();
    return null;
  }

  /** Lệnh check bắt đầu (sau `join`). */
  start(): GitConfigEnforceResult[] {
    const told: GitConfigEnforceResult[] = [];
    this.running.add(told);
    return told;
  }

  /** Lệnh check xong: so lần cuối. `found`: vừa tìm được; `all`: mọi thay đổi từ lúc nó bắt đầu, có thể trùng nhau. */
  async finish(told: GitConfigEnforceResult[]): Promise<{ found: GitConfigEnforceResult | null; all: GitConfigEnforceResult | null }> {
    try {
      const found = await this.sync();
      const droppedOrigin = [...new Set(told.flatMap((r) => r.droppedOrigin ?? []))].slice(0, 8);
      return { found, all: told.length === 0 ? null : { changes: told.flatMap((r) => r.changes), ...(droppedOrigin.length > 0 ? { droppedOrigin } : {}) } };
    } finally {
      this.running.delete(told);
    }
  }

  tell(result: GitConfigEnforceResult): void {
    for (const told of this.running) told.push(result);
  }

  private async sync(): Promise<GitConfigEnforceResult | null> {
    if (this.state === null) return null;
    const { result, state } = await this.d.settle(this.state);
    this.state = state;
    if (result) this.tell(result);
    return result;
  }
}
