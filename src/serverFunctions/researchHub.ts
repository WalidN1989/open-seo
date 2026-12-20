import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireProjectContext } from "./middleware";
import { projectScopedSchema } from "@/types/schemas/competitors";
import { csvInput } from "@/types/schemas/researchHub";
import { ResearchService } from "@/server/features/research-hub/ResearchService";
export const getHub = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema)
  .handler(({ context }) =>
    ResearchService.dashboard(context.projectId, context.project.domain),
  );
export const uploadResearch = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema.extend({ file: csvInput }))
  .handler(({ context, data }) =>
    ResearchService.save(context.projectId, "user", data.file),
  );
export const originalResearch = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema.extend({ id: z.uuid() }))
  .handler(({ context, data }) =>
    ResearchService.original(context.projectId, data.id),
  );
