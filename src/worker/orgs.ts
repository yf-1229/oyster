import { organizations } from "./db/schema";

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 推測困難な 10 桁の招待コード (紛らわしい 0/O/1/I を除く)。 */
export function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  let value = 0;
  let bits = 0;
  let code = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && code.length < 10) {
      code += CODE_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return code;
}

/** 招待コードの照合キー。入力の前後空白を落として大文字に揃える。 */
export function normalizeInviteCode(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

/** 監査ログ等に記録するときの招待コードのマスク。先頭 2 文字以外を伏せる。 */
export function maskInviteCode(code: string): string {
  if (code.length <= 2) return "*".repeat(code.length);
  return `${code.slice(0, 2)}${"*".repeat(code.length - 2)}`;
}

/**
 * グループのテナント境界になる内部組織の行。UI / API には出さない。
 * 1 グループ 1 組織で作り、group.org_id に紐付ける。
 */
export function newTenantOrg(input: {
  name: string;
  description?: string | null;
  createdBy: string;
  now: Date;
}): typeof organizations.$inferInsert {
  return {
    id: crypto.randomUUID(),
    name: input.name,
    description: input.description ?? null,
    createdBy: input.createdBy,
    createdAt: input.now,
    updatedAt: input.now,
  };
}
