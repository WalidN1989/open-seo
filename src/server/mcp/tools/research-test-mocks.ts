import { vi } from "vitest";
const capture = vi.hoisted(() => vi.fn());
vi.mock(
  "@/server/features/project-context/repositories/ProjectContextRepository",
  () => ({
    ProjectContextRepository: { excludedDomains: async () => ["reddit.com"] },
  }),
);

vi.mock("@/server/features/research-hub/ResearchService", () => ({
  ResearchService: { captureCompetitors: capture },
}));
export { capture };
