import { getVisitorConfig } from "@/config/env";
import { localClientIpFallback } from "@/config/metrics-beacon";
import { apiSend } from "@/lib/api/client";
import { handleLead } from "@/lib/leads/handle-lead";

/**
 * `POST /api/leads` (L03): el formulario de consulta del sitio. Valida, agrega la IP y el user-agent del visitante
 * (del request real) y reenvia firmado con HMAC a `POST /public/leads`. El `tenantId` sale de `TENANT_ID`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleLead(request, {
    visitor: getVisitorConfig,
    fallbackClientIp: () => localClientIpFallback(),
    send: apiSend,
  });
}
