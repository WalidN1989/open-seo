import { z } from "zod";
import { authorizedByInternalSecret } from "@/server/lib/internal-secret";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import { WOO_CATALOGUE_CONNECTION_ENV } from "@/shared/wooCatalogue";
import { CatalogueSyncService } from "./services/CatalogueSyncService";

export async function handleWooCatalogueSync(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!(await authorizedByInternalSecret(request)))
    return new Response(null, { status: 401 });
  const connection = z
    .uuid()
    .safeParse(
      (await getOptionalEnvValue(WOO_CATALOGUE_CONNECTION_ENV))?.trim(),
    );
  if (!connection.success) return new Response(null, { status: 404 });
  const status = await CatalogueSyncService.runScheduledWooCatalogue(
    connection.data,
  );
  return Response.json(
    { status },
    {
      status: status === "error" ? 503 : status === "missing" ? 404 : 200,
    },
  );
}
