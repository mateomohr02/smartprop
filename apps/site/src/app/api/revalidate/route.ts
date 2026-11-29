import { revalidateTag } from "next/cache";
import { after } from "next/server";
import { getRevalidateEnv } from "@/config/env";
import { IdempotencyStore, handleRevalidate } from "@/lib/revalidate/handle-revalidate";

const idempotency = new IdempotencyStore();

/** La segunda invalidacion corre en `after`, despues de responder: la funcion tiene que seguir viva esa espera (ver `handle-revalidate.ts`). */
export const maxDuration = 30;

/** `POST /api/revalidate`: el worker invalida tags del sitio (contrato en `packages/shared/src/site/revalidate.ts`). */
export async function POST(request: Request): Promise<Response> {
  return handleRevalidate(request, { getEnv: getRevalidateEnv, revalidateTag, idempotency, after });
}
