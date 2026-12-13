import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { researchPrompts } from "@/serverFunctions/ai-search";
import { updateTrackingSettings } from "@/serverFunctions/ai-visibility";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
export function PromptResearch({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const research = useMutation({
    mutationFn: (topic: string) =>
      researchPrompts({ data: { topic, projectId } }),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (text: string) =>
      updateTrackingSettings({ data: { projectId, prompts: [{ text }] } }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["trackingSettings", projectId] }),
    retry: false,
  });
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Prompt Research</h1>{" "}
        <Link
          className="btn btn-sm btn-ghost"
          to="/p/$projectId/ai-visibility"
          params={{ projectId }}
        >
          Open Prompt Tracking
        </Link>
      </div>
      <p className="text-sm text-base-content/70">
        Find ChatGPT questions and cited sites for a topic. US English data
        only. Volume is an estimate.
      </p>
      <form
        className="optic-report optic-search flex flex-col sm:flex-row gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("topic");
          if (typeof value !== "string") return;
          const topic = value.trim();
          if (
            topic &&
            !research.isPending &&
            window.confirm("Use one paid DataForSEO lookup for this topic?")
          ) {
            save.reset();
            research.mutate(topic);
          }
        }}
      >
        <input
          name="topic"
          required
          maxLength={100}
          aria-label="Topic"
          placeholder="Enter a topic or keyword"
          className="input w-full min-w-0 sm:flex-1"
        />
        <button
          disabled={research.isPending || save.isPending}
          className="btn btn-primary"
        >
          {research.isPending ? "Searching…" : "Research prompts"}
        </button>
      </form>
      {research.error && (
        <p role="alert">{getStandardErrorMessage(research.error)}</p>
      )}
      {research.data && (
        <section className="optic-report divide-y divide-base-300 [overflow-wrap:anywhere]">
          <header className="flex flex-wrap justify-between items-center gap-2 px-5 py-4">
            <h2 className="font-semibold">Questions</h2>
            <p role="status" className="text-sm text-base-content/70">
              {research.data.length} questions for “{research.variables}”
            </p>
          </header>
          {research.data.map((row, i) => (
            <article
              key={i}
              className="grid items-start gap-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0 space-y-2">
                <h3 className="font-medium">{row.question}</h3>
                <div className="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
                  <span className="font-medium tabular-nums">
                    Estimated volume {row.volume ?? "—"}
                  </span>
                  {row.domains.length
                    ? row.domains.map((domain, index) => (
                        <span
                          key={index}
                          className="max-w-full rounded-md bg-base-200 px-2 py-1"
                        >
                          {domain}
                        </span>
                      ))
                    : "No cited domains"}
                </div>
                {row.answer && (
                  <details className="text-sm">
                    <summary className="cursor-pointer">View answer</summary>
                    <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed">
                      {row.answer}
                    </p>
                  </details>
                )}
              </div>
              <div className="space-y-2 md:max-w-52">
                <button
                  disabled={
                    save.isPending ||
                    row.question.length > 500 ||
                    (save.isSuccess && save.variables === row.question)
                  }
                  className="btn btn-sm"
                  onClick={() => save.mutate(row.question)}
                >
                  {save.isSuccess && save.variables === row.question
                    ? "Saved"
                    : row.question.length > 500
                      ? "Over 500 characters"
                      : "Add to tracking"}
                </button>
                {save.error && save.variables === row.question && (
                  <p role="alert">{getStandardErrorMessage(save.error)}</p>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
    </section>
  );
}
