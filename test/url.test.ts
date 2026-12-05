import { describe, expect, it } from "vitest";
import { checkUrl } from "../src/shared/url";

describe("checkUrl", () => {
  it("accepts ordinary https links", () => {
    expect(checkUrl("https://docs.google.com/spreadsheets/d/x").ok).toBe(true);
    expect(checkUrl("http://example.com/a?b=1#c").ok).toBe(true);
  });

  it("rejects dangerous protocols", () => {
    expect(checkUrl("javascript:alert(1)").ok).toBe(false);
    expect(checkUrl("data:text/html,<script>alert(1)</script>").ok).toBe(false);
    expect(checkUrl("file:///etc/passwd").ok).toBe(false);
    expect(checkUrl("vbscript:msgbox(1)").ok).toBe(false);
  });

  it("rejects credentials in the authority", () => {
    const result = checkUrl("https://user:pass@example.com/");
    expect(result).toEqual({ ok: false, reason: "credentials" });
  });

  it("rejects loopback and private hosts", () => {
    for (const url of [
      "http://localhost/",
      "http://127.0.0.1/",
      "http://10.0.0.5/",
      "http://192.168.1.1/",
      "http://172.16.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://printer.local/",
      "http://service.internal/",
    ]) {
      expect(checkUrl(url).ok, url).toBe(false);
    }
  });

  it("allows a public address that merely looks private", () => {
    expect(checkUrl("http://172.32.0.1/").ok).toBe(true);
    expect(checkUrl("http://8.8.8.8/").ok).toBe(true);
  });

  it("rejects malformed and oversized values", () => {
    expect(checkUrl("not a url").ok).toBe(false);
    expect(checkUrl(`https://example.com/${"a".repeat(3000)}`).ok).toBe(false);
  });
});

describe("checkUrl の正規化されたホスト", () => {
  it("末尾のドット付きでもプライベートホストを弾く", () => {
    for (const url of [
      "http://localhost./",
      "http://localhost.:3000/",
      "http://printer.local./",
      "http://service.internal./",
      "http://nas.lan/",
      "http://router.home/",
      "http://localhost。/", // 全角の句点は IDNA で "." に畳まれる
    ]) {
      expect(checkUrl(url).ok, url).toBe(false);
    }
  });

  it("IPv4 埋め込みの IPv6 を弾く", () => {
    for (const url of [
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:7f00:1]/",
      "http://[::ffff:169.254.169.254]/",
      "http://[::ffff:a9fe:a9fe]/",
      "http://[::]/",
      "http://[fe80::1]/",
      "http://[fd00::1]/",
      "http://[ff02::1]/",
    ]) {
      expect(checkUrl(url).ok, url).toBe(false);
    }
  });

  it("予約・CGNAT の IPv4 を弾く", () => {
    for (const url of [
      "http://0.0.0.0/",
      "http://100.64.0.1/",
      "http://198.18.0.1/",
      "http://198.51.100.1/",
      "http://203.0.113.1/",
      "http://192.0.0.1/",
      "http://224.0.0.1/",
      "http://255.255.255.255/",
    ]) {
      expect(checkUrl(url).ok, url).toBe(false);
    }
  });

  it("公開 IPv6 と公開ドメインは通す", () => {
    for (const url of [
      "https://[2606:4700:4700::1111]/",
      "https://example.com/",
      "https://xn--wgv71a119e.jp/",
      "https://sub.domain.example.co.jp/path?q=1#x",
    ]) {
      expect(checkUrl(url).ok, url).toBe(true);
    }
  });

  it("制御文字・空文字は不正", () => {
    expect(checkUrl("").ok).toBe(false);
    expect(checkUrl("   ").ok).toBe(false);
    // 途中の改行は URL パーサーが黙って落とすため、保存前に弾く
    expect(checkUrl("https://exam\nple.com/")).toEqual({ ok: false, reason: "invalid" });
    expect(checkUrl("https://exam\u0000ple.com/").ok).toBe(false);
  });

  it("前後の空白は無視する", () => {
    expect(checkUrl("  https://example.com/  ").ok).toBe(true);
    expect(checkUrl("https://example.com/\n").ok).toBe(true);
  });
});

describe("IPv4 埋め込み IPv6 の残り", () => {
  it("IPv4-translated と NAT64 を弾く", () => {
    for (const url of [
      "http://[::ffff:0:127.0.0.1]/",
      "http://[::ffff:0:7f00:1]/",
      "http://[64:ff9b::7f00:1]/",
      "http://[64:ff9b:1::7f00:1]/",
    ]) {
      expect(checkUrl(url).ok, url).toBe(false);
    }
  });
});
