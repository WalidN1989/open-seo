import { z } from "zod";
import { domainField } from "./domain";
const label = z.string().trim().min(1).max(300);
export const researchInput = z.object({
  source: label.describe("Provider, report or original source"),
  scope: label.describe(
    "Stable topic including market and device where applicable",
  ),
  kind: z.enum([
    "search",
    "capture",
    "analysis",
    "finding",
    "proposal",
    "decision",
    "outcome",
  ]),
  observed: z.union([z.iso.date(), z.iso.datetime()]),
  coveredThrough: z.iso
    .datetime()
    .optional()
    .describe(
      "UTC upper bound of a completed scan only. Omit for partial results.",
    ),
  rows: z
    .array(
      z.object({
        domain: domainField.optional(),
        keyword: label.optional(),
        url: z
          .url({ protocol: /^https?$/ })
          .max(2048)
          .optional(),
        summary: z.string().trim().min(1).max(8000),
        raw: z.string().max(16000).optional(),
      }),
    )
    .min(1)
    .max(100),
});
export const csvInput = z.object({
  name: label,
  original: z.string().min(1).max(1500000),
  observed: z.iso.date().optional(),
  column: z.int().min(0).max(200).optional(),
});
export type ResearchInput = z.infer<typeof researchInput>;
