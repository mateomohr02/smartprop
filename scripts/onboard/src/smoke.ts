import {
  SITE_VERSION_HEADER,
  SMOKE_PROFILES,
  SmokeResultSchema,
  buildSmokeResult,
  type SmokeCheck,
  type SmokeProfile,
  type SmokeResult,
} from "@smartprop/shared";

/**
 * Smoke test (NF-06; D1.5 punto 4; D4 "Liberacion"). Dos perfiles (`SMOKE_PROFILES` de `@smartprop/shared`).
 * Solo hace GET (y un POST vacio al beacon): nunca crea leads ni envia emails en el sitio del cliente.
 *  - `lead_test_received` y `email_test_sent` NO se automatizan en el MVP-A: ensuciarian el CRM del cliente y
 *    enviarian un email real. Los confirma una persona con `--attest` (queda escrito en `detail`).
 *  - `event_ingest` solo prueba que la ruta del beacon responde 204 (el sitio responde siempre 204, valido o no:
 *    no confirma que el evento llego a la API; ver "deuda" del informe).
 */
export interface SmokeTarget {
  /** `https://<dominio>` (sin barra final). */
  siteUrl: string;
  /** Host viejo `*.vercel.app` que debe redirigir con 301 al dominio propio. */
  legacyHost: string | null;
  /** Ruta de una propiedad publicada (perfil `release`). */
  listingPath: string | null;
  /** Commit liberado (perfil `release`). */
  version: string | null;
  /** Verificaciones confirmadas a mano por quien corre el smoke. */
  attested: ReadonlySet<SmokeCheck>;
}

type Fetch = typeof fetch;

const TIMEOUT_MS = 15_000;

async function get(fetchImpl: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
}

interface Outcome {
  passed: boolean;
  detail?: string;
}

const NOT_ATTESTED = "pendiente: confirmelo a mano con --attest";

async function runCheck(
  check: SmokeCheck,
  target: SmokeTarget,
  fetchImpl: Fetch,
): Promise<Outcome> {
  const host = new URL(target.siteUrl).host;
  switch (check) {
    case "home_200": {
      const res = await get(fetchImpl, `${target.siteUrl}/`);
      return { passed: res.status === 200, detail: `HTTP ${String(res.status)}` };
    }
    case "listing_200": {
      if (target.listingPath === null) return { passed: false, detail: "falta --listing <ruta>" };
      const res = await get(fetchImpl, `${target.siteUrl}${target.listingPath}`);
      return { passed: res.status === 200, detail: `HTTP ${String(res.status)}` };
    }
    case "sitemap_real_domain": {
      const res = await get(fetchImpl, `${target.siteUrl}/sitemap.xml`);
      if (res.status !== 200) return { passed: false, detail: `HTTP ${String(res.status)}` };
      const body = await res.text();
      const ok = body.includes(`https://${host}`) && !/vercel\.app|localhost/i.test(body);
      return { passed: ok, detail: ok ? "dominio real" : "el sitemap no usa el dominio real" };
    }
    case "robots_production": {
      const res = await get(fetchImpl, `${target.siteUrl}/robots.txt`);
      if (res.status !== 200) return { passed: false, detail: `HTTP ${String(res.status)}` };
      const blocked = /^\s*disallow:\s*\/\s*$/im.test(await res.text());
      return {
        passed: !blocked,
        detail: blocked ? "bloquea todo (robots de vista previa)" : "indexable",
      };
    }
    case "legacy_host_301": {
      if (target.legacyHost === null) return { passed: false, detail: "falta --legacy-host" };
      const res = await get(fetchImpl, `https://${target.legacyHost}/`);
      const location = res.headers.get("location") ?? "";
      let locationHost = "";
      try {
        locationHost = new URL(location, `https://${target.legacyHost}/`).host;
      } catch {
        locationHost = "";
      }
      const ok = (res.status === 301 || res.status === 308) && locationHost === host;
      return {
        passed: ok,
        detail: `HTTP ${String(res.status)}${ok ? "" : " (no redirige al dominio propio)"}`,
      };
    }
    case "event_ingest": {
      const res = await get(fetchImpl, `${target.siteUrl}/api/e`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: target.siteUrl },
        body: JSON.stringify({ events: [] }),
      });
      return {
        passed: res.status === 204,
        detail: `HTTP ${String(res.status)} (solo prueba la ruta)`,
      };
    }
    case "version_header": {
      if (target.version === null) return { passed: false, detail: "falta --version <commit>" };
      const res = await get(fetchImpl, `${target.siteUrl}/`);
      const header = res.headers.get(SITE_VERSION_HEADER) ?? "";
      const ok =
        header !== "" && (header.startsWith(target.version) || target.version.startsWith(header));
      return {
        passed: ok,
        detail: ok ? "coincide con el commit liberado" : "no coincide con el commit liberado",
      };
    }
    case "lead_test_received":
    case "email_test_sent":
      return target.attested.has(check)
        ? { passed: true, detail: "confirmado a mano" }
        : { passed: false, detail: NOT_ATTESTED };
  }
}

export async function runSmoke(
  profile: SmokeProfile,
  target: SmokeTarget,
  fetchImpl: Fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<SmokeResult> {
  const checks: { check: SmokeCheck; passed: boolean; detail: string }[] = [];
  for (const check of SMOKE_PROFILES[profile]) {
    let outcome: Outcome;
    try {
      outcome = await runCheck(check, target, fetchImpl);
    } catch {
      outcome = { passed: false, detail: "sin respuesta" };
    }
    checks.push({ check, passed: outcome.passed, detail: (outcome.detail ?? "").slice(0, 200) });
  }
  return SmokeResultSchema.parse(buildSmokeResult(profile, checks, now()));
}

export function formatSmoke(result: SmokeResult): string[] {
  return [
    `Smoke test (${result.profile}): ${result.passed ? "VERDE" : "ROJO"}`,
    ...result.checks.map(
      (c) => `  ${c.passed ? "ok   " : "FALLA"} ${c.check.padEnd(22)} ${c.detail ?? ""}`,
    ),
  ];
}
