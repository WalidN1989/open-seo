import { createFileRoute } from "@tanstack/react-router";
import { PromptTracking } from "@/client/features/ai-visibility/PromptTracking";
export const Route = createFileRoute("/_project/p/$projectId/ai-visibility/")({
  component: Page,
});
function Page() {
  const { projectId } = Route.useParams();
  return (
    <div className="overflow-auto p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-7xl">
        <PromptTracking key={projectId} projectId={projectId} />
      </div>
    </div>
  );
}
