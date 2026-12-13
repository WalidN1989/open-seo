import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { editSchedule, getSchedules } from "@/serverFunctions/ai-visibility";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { AI_ENGINE_LABELS, type AiEngine } from "@/shared/ai-visibility";
type Cadence = "daily" | "weekly" | "monthly";
export function ScheduleControls({
  projectId,
  promptId,
  engines,
  paused,
}: {
  projectId: string;
  promptId: string;
  engines: AiEngine[];
  paused: boolean;
}) {
  const client = useQueryClient();
  const queryKey = ["aiSchedules", projectId];
  const schedules = useQuery({
    queryKey,
    queryFn: () => getSchedules({ data: { projectId } }),
    staleTime: 30000,
    retry: false,
  });
  const current = schedules.data?.rows.find((s) => s.promptId === promptId);
  const change = useMutation({
    mutationFn: (cadence: Cadence | null) =>
      editSchedule({ data: { projectId, promptId, cadence, engines } }),
    onSuccess: () => client.invalidateQueries({ queryKey }),
    retry: false,
  });
  if (!schedules.data)
    return (
      <span>
        {schedules.isError ? "Schedule unavailable" : "Checking schedule…"}
      </span>
    );
  const { available, canEdit } = schedules.data;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {current ? (
        <>
          <span>
            {current.cadence} ·{" "}
            {paused || !available
              ? "Paused"
              : "Next " + new Date(current.nextAt).toLocaleString()}{" "}
            {current.lastStatus && " · " + current.lastStatus}
          </span>
          {canEdit && (
            <button
              type="button"
              className="btn btn-xs"
              disabled={change.isPending}
              onClick={() => change.mutate(null)}
            >
              Stop schedule
            </button>
          )}
        </>
      ) : !available || !canEdit ? (
        <span>
          {available ? "Admin scheduling only" : "Scheduling unavailable"}
        </span>
      ) : (
        <select
          aria-label="Schedule prompt"
          className="select select-sm w-32"
          disabled={paused || change.isPending}
          value=""
          onChange={(e) => {
            const cadence = e.target.value;
            if (
              cadence !== "daily" &&
              cadence !== "weekly" &&
              cadence !== "monthly"
            )
              return;
            if (
              window.confirm(
                "Schedule " +
                  cadence +
                  " collection using " +
                  engines.map((m) => AI_ENGINE_LABELS[m]).join(", ") +
                  "? Up to " +
                  engines.length +
                  " paid model requests per run until stopped. The first run is one interval from now.",
              )
            )
              change.mutate(cadence);
          }}
        >
          <option value="">Manual only</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
      )}
      {change.error && (
        <p role="alert">{getStandardErrorMessage(change.error)}</p>
      )}
    </div>
  );
}
