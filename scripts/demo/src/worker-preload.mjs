// Precarga SOLO de la demo para el worker (`node --import worker-preload.mjs dist/worker/worker.js`).
//
// El revalidador real (`HttpSiteRevalidator`) llama a `https://<Tenant.domain>/api/revalidate` y por seguridad solo
// acepta https y dominios (sin IP ni puerto). En la demo los sitios corren en `127.0.0.1:<puerto>`, asi que esta
// precarga redirige UNICAMENTE esas llamadas (dominios de la demo listados en DEMO_REVALIDATE_MAP) al sitio local.
// No toca el codigo de la API ni el de la plantilla; cualquier otra URL pasa sin cambios.
const map = JSON.parse(process.env.DEMO_REVALIDATE_MAP ?? "{}");
const realFetch = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const url = new URL(raw);
    const local =
      url.protocol === "https:" && url.pathname === "/api/revalidate"
        ? map[url.hostname]
        : undefined;
    if (local) return realFetch(`${local}${url.pathname}`, init);
  } catch {
    // no es una URL absoluta: pasa tal cual
  }
  return realFetch(input, init);
};
