import "server-only";
import { draftMode } from "next/headers";
import { getPublicEnv } from "@/config/env";
import { exchangePreviewToken, revokePreviewSession } from "@/lib/api/public-preview";
import type { PreviewHandlerDeps } from "./handle-preview";

/** Dependencias reales de las rutas `/api/preview` y `/api/preview/exit` (Next, la API firmada y la hora). */
export function previewDeps(): PreviewHandlerDeps {
  return {
    exchange: exchangePreviewToken,
    now: Date.now,
    revokeSession: revokePreviewSession,
    enableDraftMode: async () => (await draftMode()).enable(),
    disableDraftMode: async () => (await draftMode()).disable(),
    // `Secure` si el sitio se sirve por https (`NEXT_PUBLIC_SITE_URL`): en local por http el navegador descartaria la cookie.
    secureCookies: getPublicEnv().NEXT_PUBLIC_SITE_URL.startsWith("https://"),
  };
}
