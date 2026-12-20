import {
  Database,
  BookOpen,
  MapPin,
  ChartLine,
  TextSearch,
  Bookmark,
  Bot,
  Gauge,
  ClipboardCheck,
  FileText,
  Globe,
  LayoutDashboard,
  Link2,
  PackageOpen,
  MessageSquare,
  Search,
  Sparkles,
  Swords,
  TrendingUp,
} from "lucide-react";
import { linkOptions } from "@tanstack/react-router";
import { GoogleGlyphMuted } from "@/client/features/gsc/GoogleGlyph";

const projectNavItems = [
  {
    to: "/p/$projectId/research" as const,
    label: "Research Hub",
    icon: Database,
  },
  {
    to: "/p/$projectId/research-reports" as const,
    label: "Reports",
    icon: FileText,
  },
  {
    to: "/p/$projectId" as const,
    label: "Dashboard",
    icon: LayoutDashboard,
    // Without exact matching, the index path is a prefix of every project
    // route and the Dashboard item would render active everywhere.
    activeOptions: { exact: true, includeSearch: false },
  },
  {
    to: "/p/$projectId/keywords" as const,
    label: "Keyword Research",
    icon: Search,
  },
  {
    to: "/p/$projectId/saved" as const,
    label: "Saved Keywords",
    icon: Bookmark,
  },
  {
    to: "/p/$projectId/rank-tracking" as const,
    label: "Rank Tracking",
    icon: TrendingUp,
  },
  {
    to: "/p/$projectId/search-performance" as const,
    label: "GSC Insights",
    icon: GoogleGlyphMuted,
  },
  {
    to: "/p/$projectId/domain" as const,
    label: "Domain Overview",
    icon: Globe,
  },
  {
    to: "/p/$projectId/backlinks" as const,
    label: "Backlinks",
    icon: Link2,
  },
  {
    to: "/p/$projectId/audit" as const,
    label: "Site Audit",
    icon: ClipboardCheck,
  },
  {
    to: "/p/$projectId/optimizations" as const,
    label: "Content Optimization",
    icon: FileText,
  },
  {
    to: "/p/$projectId/competitors" as const,
    label: "Competitors",
    icon: Swords,
  },
  {
    to: "/p/$projectId/brand-lookup" as const,
    label: "Brand Lookup",
    icon: Sparkles,
  },
  {
    to: "/p/$projectId/prompt-explorer" as const,
    label: "Prompt Explorer",
    icon: MessageSquare,
  },
  { to: "/p/$projectId/local-seo" as const, label: "Local SEO", icon: MapPin },
  {
    to: "/p/$projectId/ai-visibility/research" as const,
    label: "Prompt Research",
    icon: TextSearch,
  },
  {
    to: "/p/$projectId/ai-visibility" as const,
    label: "Prompt Tracking",
    icon: ChartLine,
    activeOptions: { exact: true, includeSearch: false },
  },
] as const;

/** Business navigation always keeps the current workspace in the address. */
export function getDemoOverviewNavItem(projectId: string) {
  return linkOptions({
    to: "/p/$projectId/modules/overview",
    params: { projectId },
    label: "Overview",
    icon: Gauge,
  });
}

export function getConnectNavGroup(projectId: string) {
  return {
    label: "Connect",
    items: [
      linkOptions({
        to: "/p/$projectId/modules",
        params: { projectId },
        label: "Business",
        icon: PackageOpen,
      }),
      linkOptions({
        to: "/p/$projectId/ai",
        params: { projectId },
        label: "AI & MCP",
        icon: Bot,
      }),
      linkOptions({
        to: "/p/$projectId/performance",
        params: { projectId },
        label: "Performance",
        icon: Gauge,
      }),
    ],
  };
}

function getProjectNavItems(projectId: string) {
  return linkOptions(
    projectNavItems.map((item) => ({
      ...item,
      params: { projectId },
      search: {},
    })),
  );
}

// Grouped by scope: "My Site" is the project's own domain (tracked data),
// "Research" is point-at-anything lookup tools.
export function getProjectNavGroups(projectId: string, agency = false) {
  const all = getProjectNavItems(projectId);
  const byPath = (path: (typeof projectNavItems)[number]["to"]) =>
    all.find((i) => i.to === path)!;

  return [
    {
      label: "Overview",
      items: [byPath("/p/$projectId")],
    },
    {
      label: "Research",
      items: [
        byPath("/p/$projectId/keywords"),
        byPath("/p/$projectId/domain"),
        byPath("/p/$projectId/backlinks"),
        byPath("/p/$projectId/competitors"),
        byPath("/p/$projectId/brand-lookup"),
      ],
    },
    {
      label: "AI Visibility",
      items: [
        byPath("/p/$projectId/ai-visibility/research"),
        byPath("/p/$projectId/prompt-explorer"),
        byPath("/p/$projectId/ai-visibility"),
      ],
    },

    {
      label: "My Site",
      items: [
        byPath("/p/$projectId/search-performance"),
        byPath("/p/$projectId/rank-tracking"),
        byPath("/p/$projectId/local-seo"),
        byPath("/p/$projectId/saved"),
        byPath("/p/$projectId/research"),
        byPath("/p/$projectId/audit"),
      ],
    },
    {
      label: "AI Tools",
      items: [
        byPath("/p/$projectId/research-reports"),
        ...(agency
          ? [
              linkOptions({
                to: "/p/$projectId/settings/context",
                params: { projectId },
                label: "Context",
                icon: BookOpen,
              }),
              linkOptions({
                to: "/p/$projectId/ai",
                params: { projectId },
                label: "Agent setup",
                icon: Bot,
              }),
            ]
          : []),
      ],
    },
    { label: "Content", items: [byPath("/p/$projectId/optimizations")] },
  ];
}

export const dataforseoHelpLinkOptions = linkOptions({
  to: "/help/dataforseo-api-key",
});

// Opt in only project SEO destinations, never business, settings or chat.
export function usesSeoDesign(pathname: string) {
  const route = pathname
    .replace(/^\/p\/[^/]+(?=\/|$)/, "/p/$projectId")
    .replace(/\/$/, "");
  return projectNavItems.some(
    ({ to }) =>
      route === to || (to !== "/p/$projectId" && route.startsWith(to + "/")),
  );
}
