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
      <h1 className="text-2xl font-semibold">Prompt Research</h1>
      <p>
        Find ChatGPT questions and cited sites for a topic. US English data
        only. Volume is an estimate.
      </p>
      <form
        className="flex flex-wrap gap-3 rounded-xl border border-base-300 bg-base-100 p-4"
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
          className="input flex-1 min-w-40"
        />
        <button
          disabled={research.isPending || save.isPending}
          className="btn btn-primary"
        >
          {research.isPending ? "Searching…" : "Research prompts"}
        </button>
      </form>
      <Link
        className="link"
        to="/p/$projectId/ai-visibility"
        params={{ projectId }}
      >
        Open Prompt Tracking
      </Link>
      {research.error && (
        <p role="alert">{getStandardErrorMessage(research.error)}</p>
      )}
      {research.data && (
        <p role="status">
          {research.data.length} questions for “{research.variables}”
        </p>
      )}
      {research.data?.map((row, i) => (
        <article
          key={i}
          className="space-y-3 rounded-xl border border-base-300 bg-base-100 p-4"
        >
          <h2 className="font-medium">{row.question}</h2>
          <p className="text-sm">
            Estimated volume {row.volume ?? "—"} ·{" "}
            {row.domains.join(", ") || "No cited domains"}
          </p>
          {row.answer && (
            <details>
              <summary className="cursor-pointer">View answer</summary>
              <p className="whitespace-pre-wrap break-words">{row.answer}</p>
            </details>
          )}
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
        </article>
      ))}
    </section>
  );
}
