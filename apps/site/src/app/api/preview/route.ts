import { handlePreview } from "@/lib/preview/handle-preview";
import { previewDeps } from "@/lib/preview/preview-deps";

export const dynamic = "force-dynamic";

/** `GET /api/preview?token=...`: canjea el token de la vista previa y abre el draft mode (L07). Ver `handlePreview`. */
export async function GET(request: Request): Promise<Response> {
  return handlePreview(request, previewDeps());
}
