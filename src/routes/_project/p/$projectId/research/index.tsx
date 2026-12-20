import { createFileRoute } from "@tanstack/react-router";
import { ResearchHub } from "@/client/features/research-hub/ResearchHub";
export const Route = createFileRoute("/_project/p/$projectId/research/")({
  component: Page,
});
function Page() {
  const { projectId } = Route.useParams();
  return <ResearchHub key={projectId} projectId={projectId} />;
}
