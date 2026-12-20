import type { ReactNode } from "react";
import { Database } from "lucide-react";
import { toast } from "sonner";
import type { getHub } from "@/serverFunctions/researchHub";
import { suggestProjectCompetitors } from "@/serverFunctions/projectContext";
import type { Tab } from "./ResearchTable";
const box = "rounded-xl border border-base-300 bg-base-100 p-5";
export function ResearchSidebar({
  data,
  projectId,
  go,
  busy,
  run,
  restore,
}: {
  data: Awaited<ReturnType<typeof getHub>>;
  projectId: string;
  go: (tab: Tab) => void;
  busy: boolean;
  run: (task: () => Promise<unknown>) => void;
  restore: (d: string) => ReactNode;
}) {
  const files = data.history.filter((h) => h.kind === "csv");
  const checkpoint = data.history
    .flatMap((h) => (h.coveredThrough ? [h.coveredThrough] : []))
    .toSorted()
    .at(-1);
  return (
    <aside className="space-y-4">
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-5">
        <h2 className="font-semibold">Next research check</h2>
        <p className="mt-2 text-sm">
          Latest completed coverage {checkpoint ?? "—"}
        </p>
        <p className="mt-2 text-xs text-base-content/70">
          Check the date for each source and scope before scanning again.
          Imports do not advance coverage.
        </p>
        <button
          className="btn btn-link btn-xs mt-3 px-0"
          onClick={() => go("Research history")}
        >
          View research history →
        </button>
      </div>
      <div className={box}>
        <h2 className="font-semibold">
          Excluded domains · {data.excluded.length}
        </h2>
        <p className="my-2 text-xs text-base-content/60">
          Skipped for this project. Original evidence is retained.
        </p>
        {data.excluded.slice(0, 5).map((d) => (
          <div
            className="flex items-center justify-between gap-1 py-1 text-sm"
            key={d}
          >
            <span className="break-all">{d}</span>
            {restore(d)}
          </div>
        ))}
        <button
          className="btn btn-link btn-xs mt-3 px-0"
          onClick={() => go("Excluded")}
        >
          Manage exclusions →
        </button>
      </div>
      <div className={box}>
        <h2 className="flex items-center gap-2 font-semibold">
          <Database className="size-4" />
          Research sources
        </h2>
        <p className="my-2 text-sm">
          {files.length} CSV files · {data.records.length} saved rows
        </p>
        <button
          className="btn btn-sm"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                "Request new competitor suggestions using DataForSEO credits?",
              )
            )
              run(async () => {
                const result = await suggestProjectCompetitors({
                  data: { projectId },
                });
                if (result.status === "no_keywords")
                  toast.error("Research or save keywords first.");
                else {
                  go("Suggestions");
                  toast.success("Research saved");
                }
              });
          }}
        >
          Suggest from keywords
        </button>
        <p className="mt-2 text-xs text-base-content/60">
          Uses credits. Viewing saved data is free.
        </p>
      </div>
    </aside>
  );
}
