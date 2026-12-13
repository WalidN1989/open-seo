import { ScheduleControls } from "./ScheduleControls";
import { checkTrackedPrompt } from "@/serverFunctions/ai-search";
import { LatestResults } from "./LatestResults";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTrackingSettings,
  updateTrackingSettings,
} from "@/serverFunctions/ai-visibility";
import type { AiTrackerPatch } from "@/types/schemas/ai-visibility";
import { AI_ENGINE_LABELS, type AiEngine } from "@/shared/ai-visibility";
import { getStandardErrorMessage } from "@/client/lib/error-messages";

export function TrackingSettings({ projectId }: { projectId: string }) {
  const [prompt, setPrompt] = useState("");
  const client = useQueryClient();
  const queryKey = ["trackingSettings", projectId];
  const settings = useQuery({
    queryKey,
    queryFn: () => getTrackingSettings({ data: { projectId } }),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (patch: AiTrackerPatch) =>
      updateTrackingSettings({ data: { projectId, ...patch } }),
    onSuccess: (data, patch) => {
      client.setQueryData(queryKey, data);
      if (patch.prompts?.some((p) => !p.id)) setPrompt("");
    },
  });
  const check = useMutation({
    mutationFn: (promptId: string) =>
      checkTrackedPrompt({
        data: { projectId, promptId, engines: settings.data?.engines ?? [] },
      }),
    retry: false,
    onSettled: async () => {
      await Promise.all(
        ["aiTrend", "latestTrackingResults"].map((key) =>
          client.invalidateQueries({ queryKey: [key, projectId] }),
        ),
      );
    },
  });
  if (settings.isError)
    return (
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => void settings.refetch()}
      >
        Retry loading prompts
      </button>
    );
  if (settings.isPending) return <p role="status">Loading prompts…</p>;
  const engines: AiEngine[] = settings.data?.engines ?? ["chatgpt", "gemini"];
  return (
    <fieldset
      disabled={check.isPending || save.isPending || settings.data?.enabled}
      className="mt-4 space-y-3 border-t border-base-300 pt-4"
    >
      <legend className="font-semibold">Tracking settings</legend>
      <p className="text-sm">
        Saving prompts is free. Scheduling is optional and uses paid model
        requests. Stop and recreate schedules after changing models.
      </p>
      <div className="flex flex-wrap gap-2">
        {(["chatgpt", "claude", "gemini", "perplexity"] as const).map(
          (engine) => {
            const active = engines.includes(engine);
            return (
              <button
                type="button"
                key={engine}
                aria-pressed={active}
                disabled={active && engines.length === 1}
                className="btn btn-sm"
                onClick={() =>
                  save.mutate({
                    engines: active
                      ? engines.filter((e) => e !== engine)
                      : [...engines, engine],
                  })
                }
              >
                {active ? "✓ " : ""}
                {AI_ENGINE_LABELS[engine]}
              </button>
            );
          },
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (prompt.trim() && !save.isPending)
            save.mutate({ prompts: [{ text: prompt.trim() }] });
        }}
      >
        <input
          className="input min-w-0 flex-1"
          aria-label="Prompt to track"
          placeholder="Enter a customer question"
          maxLength={500}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button
          className="btn btn-primary"
          disabled={!prompt.trim()}
          type="submit"
        >
          Add prompt
        </button>
      </form>
      {save.isError && (
        <p role="alert" className="text-error">
          {getStandardErrorMessage(save.error)}
        </p>
      )}
      {check.isError && (
        <p role="alert" className="text-error">
          {getStandardErrorMessage(check.error)}
        </p>
      )}
      {check.isPending && <p role="status">Collecting model answers…</p>}
      {settings.data?.prompts.map((p) => (
        <div
          key={p.id}
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <span className="break-words min-w-40 flex-1">{p.text}</span>
          <ScheduleControls
            projectId={projectId}
            promptId={p.id}
            engines={engines}
            paused={p.paused}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={p.paused}
            onClick={() => {
              if (
                window.confirm(
                  "Send this prompt to " +
                    engines
                      .map((engine) => AI_ENGINE_LABELS[engine])
                      .join(", ") +
                    " for a fresh answer? This uses up to " +
                    engines.length +
                    " paid provider requests.",
                )
              )
                check.mutate(p.id);
            }}
          >
            Run now
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              save.mutate({ prompts: [{ ...p, paused: !p.paused }] })
            }
          >
            {p.paused ? "Resume" : "Pause"}
          </button>
        </div>
      ))}
      <LatestResults projectId={projectId} />
    </fieldset>
  );
}
