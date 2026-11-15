import { handlePreviewExit } from "@/lib/preview/handle-preview";
import { previewDeps } from "@/lib/preview/preview-deps";

export const dynamic = "force-dynamic";

/** `GET /api/preview/exit`: cierra la vista previa (apaga el draft mode y borra la sesion). Ver `handlePreviewExit`. */
export async function GET(request: Request): Promise<Response> {
  return handlePreviewExit(request, previewDeps());
}
