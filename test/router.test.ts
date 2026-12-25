import { describe, expect, it } from "vitest";
import { isAnonPublicRoute, parseRoute } from "../src/client/router";

describe("parseRoute", () => {
  it("resolves the existing routes", () => {
    expect(parseRoute("/")).toEqual({ name: "home" });
    expect(parseRoute("/login")).toEqual({ name: "login" });
    expect(parseRoute("/signup")).toEqual({ name: "signup" });
    expect(parseRoute("/home")).toEqual({ name: "announcements" });
    expect(parseRoute("/members")).toEqual({ name: "announcements" });
    expect(parseRoute("/admin")).toEqual({ name: "announcements" });
    expect(parseRoute("/preview")).toEqual({ name: "preview" });
    expect(parseRoute("/docs")).toEqual({ name: "docs" });
    expect(parseRoute("/pricing")).toEqual({ name: "pricing" });
    expect(parseRoute("/terms")).toEqual({ name: "terms" });
    expect(parseRoute("/privacy")).toEqual({ name: "privacy" });
    expect(parseRoute("/licenses")).toEqual({ name: "licenses" });
    expect(parseRoute("/groups")).toEqual({ name: "groups" });
    expect(parseRoute("/groups/abc-123")).toEqual({ name: "group", id: "abc-123" });
    expect(parseRoute("/groups/abc-123/")).toEqual({ name: "group", id: "abc-123" });
  });

  it("returns notfound for unknown paths instead of guessing a route", () => {
    expect(parseRoute("/nonexistent-test-xyz")).toEqual({ name: "notfound" });
    expect(parseRoute("/foo/bar")).toEqual({ name: "notfound" });
    expect(parseRoute("/login/extra")).toEqual({ name: "notfound" });
    expect(parseRoute("/groups/")).toEqual({ name: "notfound" });
  });
});

describe("isAnonPublicRoute", () => {
  it("keeps unknown paths on the 404 page instead of bouncing to /login (issue #49)", () => {
    expect(isAnonPublicRoute(parseRoute("/nonexistent-test-xyz"))).toBe(true);
    expect(isAnonPublicRoute(parseRoute("/foo/bar"))).toBe(true);
  });

  it("keeps the public pages accessible when logged out", () => {
    for (const path of ["/", "/login", "/signup", "/preview", "/docs", "/pricing", "/terms", "/privacy", "/licenses"]) {
      expect(isAnonPublicRoute(parseRoute(path))).toBe(true);
    }
  });

  it("still sends login-required routes to /login when logged out", () => {
    expect(isAnonPublicRoute(parseRoute("/home"))).toBe(false);
    expect(isAnonPublicRoute(parseRoute("/members"))).toBe(false);
    expect(isAnonPublicRoute(parseRoute("/groups"))).toBe(false);
    expect(isAnonPublicRoute(parseRoute("/groups/abc-123"))).toBe(false);
  });
});
