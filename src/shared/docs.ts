import { translate, type Locale, type MessageKey } from "./i18n";

/**
 * アプリ内の機能ガイド。/docs で表示し、ログイン前後の両方からリンクする。
 * 文言は shared/i18n.ts の辞書が正。ここは並び順・アンカー・リンク先だけを持つ。
 */
export type DocsSection = {
  id: string;
  title: string;
  summary: string;
  points: string[];
  /** 関連する画面のパス (ログイン後)。 */
  link?: { label: string; href: string };
};

type DocsSectionSpec = {
  id: string;
  points: number;
  link?: { href: string };
};

const SECTION_SPECS: DocsSectionSpec[] = [
  { id: "board", points: 6, link: { href: "/home" } },
  { id: "calendar", points: 4, link: { href: "/home" } },
  { id: "recurrence", points: 4, link: { href: "/home" } },
  { id: "comments", points: 3 },
  { id: "checklist", points: 2 },
  { id: "dependencies", points: 3 },
  { id: "search", points: 3 },
  { id: "templates", points: 4, link: { href: "/home" } },
  { id: "automation", points: 6, link: { href: "/home" } },
  { id: "digest", points: 3, link: { href: "/home" } },
  { id: "decisions-logs", points: 4 },
  { id: "events", points: 2 },
  { id: "files", points: 3 },
  { id: "survey", points: 4 },
  { id: "org", points: 4, link: { href: "/home?tab=settings" } },
  { id: "permissions", points: 6, link: { href: "/home?tab=settings" } },
  { id: "history", points: 2 },
  { id: "notifications", points: 3 },
  { id: "integrations", points: 5 },
];

function docsKey(id: string, suffix: string): MessageKey {
  return `docs.${id}.${suffix}` as MessageKey;
}

export function docsSections(locale: Locale): DocsSection[] {
  return SECTION_SPECS.map((spec) => ({
    id: spec.id,
    title: translate(locale, docsKey(spec.id, "title")),
    summary: translate(locale, docsKey(spec.id, "summary")),
    points: Array.from({ length: spec.points }, (_, index) =>
      translate(locale, docsKey(spec.id, `p${index + 1}`)),
    ),
    ...(spec.link
      ? { link: { label: translate(locale, docsKey(spec.id, "link")), href: spec.link.href } }
      : {}),
  }));
}
