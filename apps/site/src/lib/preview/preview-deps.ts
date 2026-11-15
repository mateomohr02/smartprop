import "server-only";
import { draftMode } from "next/headers";
import { getPublicEnv } from "@/config/env";
import { exchangePreviewToken } from "@/lib/api/public-preview";
import type { PreviewHandlerDeps } from "./handle-preview";
import { getPreviewStore } from "./session-store";

/** Dependencias reales de las rutas `/api/preview` y `/api/preview/exit` (Next, la API firmada y la sesion en memoria). */
export function previewDeps(): PreviewHandlerDeps {
  return {
    exchange: exchangePreviewToken,
    store: getPreviewStore(),
    enableDraftMode: async () => (await draftMode()).enable(),
    disableDraftMode: async () => (await draftMode()).disable(),
    // `Secure` solo desplegado (https), igual que HSTS: en local por http el navegador descartaria la cookie.
    secureCookies: Boolean(getPublicEnv().VERCEL_ENV),
  };
}
