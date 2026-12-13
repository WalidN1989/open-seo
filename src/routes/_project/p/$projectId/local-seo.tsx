import { createFileRoute } from "@tanstack/react-router";
import { LocalSeo } from "@/client/features/ai-visibility/LocalSeo";
export const Route = createFileRoute("/_project/p/$projectId/local-seo")({
  component: Page,
});
function Page() {
  const { projectId } = Route.useParams();
  return (
    <div className="overflow-auto p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-7xl">
        <LocalSeo key={projectId} projectId={projectId} />
      </div>
    </div>
  );
}
