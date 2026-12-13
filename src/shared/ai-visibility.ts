import {
  getIsoCountryCode,
  LOCATION_OPTIONS,
} from "@/shared/keyword-locations";
import { supportsWebSearchCountry } from "@/shared/prompt-search-countries";

export type AiEngine =
  | "chatgpt"
  | "gemini"
  | "google_ai_overview"
  | "google_ai_mode"
  | "claude"
  | "perplexity";
export const AI_ENGINE_LABELS: Record<AiEngine, string> = {
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  google_ai_overview: "Google AI Overviews",
  google_ai_mode: "Google AI Mode",
  claude: "Claude",
  perplexity: "Perplexity",
};
/**
 * Engines DataForSEO has no LLM Scraper for. Their answers come from the live
 * LLM Responses API, at live API pricing. Each name is also its API model slug.
 */
type AiModelApiEngine = Extract<AiEngine, "claude" | "perplexity">;
export type AiObservationStatus = "pending" | "completed" | "failed";
/** Prompts without a chosen topic are grouped here. */
export const AI_DEFAULT_TOPIC = "General";
/** Unarchived prompts one project can track. */
export const AI_PROMPT_LIMIT = 300;
export interface AiBrand {
  name: string;
  domain: string;
  own: boolean;
}
/** The auto-created project's name. It is never matched as the project's brand. */
export function isDefaultProjectName(name: string) {
  return name.trim().toLowerCase() === "default";
}
/** The name AI visibility looks for in answers. */
export function ownBrandName(project: {
  name: string;
  brandName: string | null;
}) {
  return project.brandName || project.name;
}
/**
 * What a brand goes by, on screen and when matching answers. "Default" names the
 * auto-created project, not a business, so that project goes by its website. A
 * competitor can really be called that, so it keeps its name.
 */
export function aiBrandLabel(brand: Pick<AiBrand, "name" | "domain" | "own">) {
  return brand.own && isDefaultProjectName(brand.name)
    ? brand.domain
    : brand.name;
}
export interface AiRun {
  id: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  trigger: "baseline" | "scheduled" | "manual";
  expected: number;
  completed: number;
  failed: number;
  pending: number;
  createdAt: string;
  completedAt: string | null;
  pollAfterSeconds: number;
}
export interface AiBrandResult {
  name: string;
  domain: string;
  own: boolean;
  mentioned: boolean;
  cited: boolean;
  /** Character offset of the first mention in the answer, or null. */
  firstMention: number | null;
}
export interface AiObservationRow {
  id: string;
  runId: string;
  promptId: string;
  prompt: string;
  topic: string;
  branded: boolean;
  engine: AiEngine;
  status: AiObservationStatus;
  answerStatus: "answered" | "no_answer" | null;
  brands: AiBrandResult[];
  citationCount: number;
  collectedAt: string | null;
  error: string | null;
}
export interface AiBrandSummary {
  name: string;
  domain: string;
  own: boolean;
  /** Answered collections in scope; the denominator for both rates. */
  answers: number;
  mentions: number;
  citations: number;
  /** Sum and count of mention positions (1 = named first) in answers naming it. */
  positionTotal: number;
  positionCount: number;
}
export interface AiResults {
  runId: string | null;
  run: AiRun | null;
  rows: AiObservationRow[];
  totalCount: number;
  nextCursor: string | null;
  summaries: AiBrandSummary[];
  coverage: {
    expected: number;
    completed: number;
    noAnswer: number;
    failed: number;
    pending: number;
  };
  appliedFilters: {
    topic?: string;
    engines?: AiEngine[];
    competitorGap: boolean;
    branded: string;
  };
  truncated: boolean;
}
export interface AiSource {
  url: string;
  domain: string;
  title: string | null;
  position: number;
}
export interface AiAnswer {
  observation: AiObservationRow;
  answerText: string | null;
  answerMarkdown: string | null;
  /** Cited pages, in the engine's order. */
  sources: AiSource[];
  /** Where each mentioned brand appears in answerText. */
  mentions: { domain: string; spans: { start: number; end: number }[] }[];
  requestedLocationCode: number;
  requestedLanguageCode: string;
  truncated: boolean;
}
export interface AiSourceRow {
  key: string;
  url: string | null;
  domain: string;
  title: string | null;
  ownership: "own" | "competitor" | "other";
  answerCount: number;
  promptCount: number;
  /** The tracked prompts whose answers cited this source. */
  promptIds: string[];
  engines: { engine: AiEngine; answerCount: number }[];
  observationIds: string[];
  truncated: boolean;
}
export interface AiSources {
  runId: string | null;
  rows: AiSourceRow[];
  totalCount: number;
  nextCursor: string | null;
  coverage: AiResults["coverage"];
  appliedFilters: AiResults["appliedFilters"] & {
    ownership: "all" | "own" | "competitor" | "other";
  };
  groupBy: "url" | "domain";
  truncated: boolean;
}

export interface AiTrendCoverage {
  runs: number;
  expected: number;
  answered: number;
  noAnswer: number;
  failed: number;
}
export interface AiTrendPeriod {
  start: string;
  end: string;
  coverage: AiTrendCoverage;
}
/**
 * One metric over prompt/engine/market/brand-identity cells. Each rate is the mean of the
 * cells' own rates, so every cell counts equally in both periods.
 */
export interface AiTrendMetric {
  /** Mean over matched cells, or over every current cell without a comparison. */
  current: number | null;
  previous: number | null;
  /** Percentage points, only when the comparison is fair. */
  change: number | null;
  matchedCells: number;
  currentCells: number;
  previousCells: number;
}
export type AiTrendComparison =
  | "comparable"
  | "incomplete"
  | "scope_changed"
  | "no_previous"
  | "no_data";
export interface AiTrend {
  days: number;
  comparison: AiTrendComparison;
  current: AiTrendPeriod;
  previous: AiTrendPeriod;
  mentions: AiTrendMetric;
  citations: AiTrendMetric;
  engines: {
    engine: AiEngine;
    mentions: AiTrendMetric;
    citations: AiTrendMetric;
  }[];
  /** One point per finished baseline or scheduled run, oldest first. */
  runs: {
    runId: string;
    createdAt: string;
    mentionRate: number | null;
    citationRate: number | null;
    coverage: AiTrendCoverage;
  }[];
}

/**
 * Countries from the shared market list that DataForSEO cannot collect for an
 * engine. Keep in sync with each engine's DataForSEO locations endpoint.
 */
const AI_UNSUPPORTED_LOCATIONS: Record<AiEngine, readonly number[]> = {
  chatgpt: [
    2016, 2162, 2166, 2184, 2275, 2316, 2344, 2446, 2531, 2534, 2535, 2570,
    2574, 2580, 2612, 2772, 2831, 2832, 2833, 2862,
  ],
  gemini: [],
  google_ai_overview: [],
  // AI Mode has no locations endpoint of its own. Every country and language
  // in the shared market list had returned an answer by 2026-11-13.
  google_ai_mode: [],
  claude: liveUnsupportedLocations("claude"),
  perplexity: liveUnsupportedLocations("perplexity"),
};

/** Countries a live engine's web search does not accept. */
function liveUnsupportedLocations(engine: AiModelApiEngine): number[] {
  return LOCATION_OPTIONS.filter(
    (option) =>
      !supportsWebSearchCountry(
        engine,
        getIsoCountryCode(option.code).toUpperCase(),
      ),
  ).map((option) => option.code);
}

/** The selected engines that cannot collect in this country. */
export function aiEnginesWithoutLocation(
  engines: readonly AiEngine[],
  locationCode: number,
): AiEngine[] {
  return engines.filter((engine) =>
    AI_UNSUPPORTED_LOCATIONS[engine].includes(locationCode),
  );
}

export function aiCountryLabel(locationCode: number): string {
  return (
    LOCATION_OPTIONS.find((option) => option.code === locationCode)?.label ??
    `Location ${locationCode}`
  );
}
