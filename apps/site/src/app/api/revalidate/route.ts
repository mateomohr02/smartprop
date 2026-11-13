import { revalidateTag } from "next/cache";
import { getRevalidateEnv } from "@/config/env";
import { IdempotencyStore, handleRevalidate } from "@/lib/revalidate/handle-revalidate";

const idempotency = new IdempotencyStore();

/** `POST /api/revalidate`: el worker invalida tags del sitio (contrato en `packages/shared/src/site/revalidate.ts`). */
export async function POST(request: Request): Promise<Response> {
  return handleRevalidate(request, { getEnv: getRevalidateEnv, revalidateTag, idempotency });
}
