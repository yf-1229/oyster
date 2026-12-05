import { TEXT_LIMITS } from "./limits";

const BLOCKED_PROTOCOLS = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:"]);

/** 社内・家庭内でだけ解決する名前。末尾のドットを落としてから比べる。 */
const BLOCKED_HOST_SUFFIXES = [
  ".local",
  ".localhost",
  ".internal",
  ".home.arpa",
  ".lan",
  ".home",
  ".localdomain",
];

/** 予約・プライベートな IPv4 の範囲。CIDR のネットワークアドレスとプレフィックス長。 */
const BLOCKED_V4_RANGES: Array<[string, number]> = [
  ["0.0.0.0", 8], // このネットワーク
  ["10.0.0.0", 8], // プライベート
  ["100.64.0.0", 10], // キャリア NAT (CGNAT)
  ["127.0.0.0", 8], // ループバック
  ["169.254.0.0", 16], // リンクローカル (クラウドのメタデータ)
  ["172.16.0.0", 12], // プライベート
  ["192.0.0.0", 24], // IETF プロトコル割り当て
  ["192.0.2.0", 24], // ドキュメント用
  ["192.168.0.0", 16], // プライベート
  ["198.18.0.0", 15], // ベンチマーク用
  ["198.51.100.0", 24], // ドキュメント用
  ["203.0.113.0", 24], // ドキュメント用
  ["224.0.0.0", 4], // マルチキャスト
  ["240.0.0.0", 4], // 予約 (ブロードキャスト含む)
];

function ipv4ToNumber(value: string): number | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet > 255)) return null;
  return (
    ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0
  );
}

function maskFor(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function isBlockedV4(address: number): boolean {
  return BLOCKED_V4_RANGES.some(([network, prefix]) => {
    const start = ipv4ToNumber(network);
    if (start === null) return false;
    return ((address & maskFor(prefix)) >>> 0) === ((start & maskFor(prefix)) >>> 0);
  });
}

/** "::" を含む IPv6 表記を 8 個の 16bit に展開する。壊れていれば null。 */
function parseIPv6(value: string): number[] | null {
  let text = value.toLowerCase();
  if (text.includes("%")) return null; // ゾーン ID 付きは保存しない
  if (text.includes(".")) {
    // 末尾が IPv4 の埋め込み表記 (::ffff:127.0.0.1)。URL は通常 16bit に正規化するが念のため。
    const lastColon = text.lastIndexOf(":");
    const embedded = ipv4ToNumber(text.slice(lastColon + 1));
    if (embedded === null) return null;
    const high = (embedded >>> 16).toString(16);
    const low = (embedded & 0xffff).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const parts = text.split("::");
  if (parts.length > 2) return null;
  const parseGroups = (part: string | undefined) =>
    part ? part.split(":").map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN)) : [];
  const left = parseGroups(parts[0]);
  const right = parts.length === 2 ? parseGroups(parts[1]) : [];
  const missing = 8 - left.length - right.length;
  if (parts.length === 1) {
    if (left.length !== 8) return null;
    return left;
  }
  if (missing < 0) return null;
  const hextets = [...left, ...Array.from({ length: missing }, () => 0), ...right];
  if (hextets.length !== 8 || hextets.some((hextet) => !Number.isInteger(hextet))) return null;
  return hextets;
}

function isBlockedV6(hextets: number[]): boolean {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = hextets;
  const firstFiveZero = a === 0 && b === 0 && c === 0 && d === 0 && e === 0;
  // ::/96 (未指定・ループバック ::1・旧 IPv4 互換)
  if (firstFiveZero && f === 0) return true;
  // ::ffff:0:0/96 (IPv4 埋め込み) は埋め込まれた IPv4 を同じ基準で判定する
  if (firstFiveZero && f === 0xffff) return isBlockedV4(((g << 16) | h) >>> 0);
  // ::ffff:0:0:0/96 (IPv4-translated) は予約済み
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0xffff) return true;
  // 64:ff9b::/32 (NAT64。1::/48 のローカル用も含む)
  if (a === 0x64 && b === 0xff9b) return true;
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 ユニークローカル
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 リンクローカル
  if ((a & 0xff00) === 0xff00) return true; // ff00::/8 マルチキャスト
  return false;
}

/** ループバック・プライベート・リンクローカル・予約アドレスか。 */
function isPrivateHost(host: string): boolean {
  const bare = host.replace(/^\[/, "").replace(/\]$/, "").replace(/\.+$/, "").toLowerCase();
  if (!bare) return true;
  if (bare === "localhost") return true;
  if (bare.includes(":")) {
    const hextets = parseIPv6(bare);
    return hextets === null ? true : isBlockedV6(hextets);
  }
  const v4 = ipv4ToNumber(bare);
  if (v4 !== null) return isBlockedV4(v4);
  return BLOCKED_HOST_SUFFIXES.some((suffix) => bare === suffix.slice(1) || bare.endsWith(suffix));
}

/** 制御文字 (改行・タブ・NUL) は URL の意味を変えるので受け付けない。 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * 共有リンクとして保存してよい URL か。http/https のみ、認証情報なし、
 * ローカル/プライベートホストなし。
 *
 * 判定は URL パーサーが正規化した hostname に対して行う (`127.000.000.001` や
 * `0x7f000001` も `127.0.0.1` に畳まれる)。末尾のドット (`localhost.`)、
 * IPv4 埋め込みの IPv6 (`[::ffff:127.0.0.1]`) も同じ基準で弾く。
 *
 * サーバー側で fetch する機能を足すときは、リダイレクトの各ホップでもこれを検証すること。
 * DNS で引くとプライベート IP になる名前 (nip.io など) はここでは判定できない。
 */
export function checkUrl(value: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, reason: "invalid" };
  if (trimmed.length > TEXT_LIMITS.url) return { ok: false, reason: "too_long" };
  if (CONTROL_CHARS.test(trimmed)) return { ok: false, reason: "invalid" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (BLOCKED_PROTOCOLS.has(url.protocol)) return { ok: false, reason: "blocked_protocol" };
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "unsupported_protocol" };
  }
  if (url.username || url.password) return { ok: false, reason: "credentials" };
  if (!url.hostname) return { ok: false, reason: "invalid" };
  if (isPrivateHost(url.hostname)) return { ok: false, reason: "private_host" };
  return { ok: true };
}

/**
 * ブラウザ通知 (Web Push) の購読エンドポイントとして保存してよい URL か。
 * Worker が実際に POST する URL なので、共有リンクより厳しく **https のみ** とし、
 * プライベートアドレスを弾く (SSRF 対策)。各ブラウザの配信サービスはすべて https。
 */
export function checkPushEndpoint(value: string): { ok: true } | { ok: false; reason: string } {
  const checked = checkUrl(value);
  if (!checked.ok) return checked;
  if (new URL(value.trim()).protocol !== "https:") return { ok: false, reason: "unsupported_protocol" };
  return { ok: true };
}
