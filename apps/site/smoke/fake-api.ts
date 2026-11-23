import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PublicListingDetailDto } from "@smartprop/shared/site";
import { toCard } from "../src/test-utils/listing-dto";

/**
 * API falsa para la prueba de humo del sitio. Verifica la firma HMAC `SP-HMAC-V1` con su PROPIA implementacion
 * (escrita desde la especificacion del protocolo, no importada del sitio), el tiempo y que el nonce no se repita,
 * y sirve las rutas publicas (`/public/site`, `/listings`, `/listings/map`, `/listings/:locale/:slug`, `/locations`,
 * `/sitemap`). Cuenta los pedidos para comprobar que ISR evita volver a llamar a la API y guarda las queries que
 * recibio (para comprobar, por ejemplo, que los precios viajan en la unidad minima).
 */
export interface FakeApi {
  url: string;
  /** Pedidos autenticados por ruta (sin query). */
  hits: Map<string, number>;
  /** Queries (texto) de cada pedido autenticado por ruta. */
  queries: Map<string, string[]>;
  /** Pedidos rechazados por firma, tiempo o nonce. */
  rejected: { count: number };
  setSite(dto: unknown): void;
  /** Publicaciones por estado: `published` figuran en listado, mapa y sitemap; `gone` responde 410; el resto, 404. */
  setListings(listings: FakeListing[]): void;
  /** Si es verdadero, TODAS las rutas de listado responden 503 (API caida). */
  setListingsDown(down: boolean): void;
  /**
   * Vista previa (L07): emite un token con la FORMA del contrato (`<claims>.<firma>`) que vale para UN canje y devuelve
   * `draft` marcado `preview: true`. Un token desconocido, vencido (`expireToken`) o ya usado responde 401.
   */
  issuePreviewToken(draft: unknown): string;
  expireToken(token: string): void;
  /** Sesiones de vista previa creadas por el canje; `expireSession` la vence (la API responde 404). */
  expireSession(sessionId: string): void;
  sessionIds(): string[];
  /** Lecturas de sesion (`GET /public/site/preview/:sessionId`) con firma valida, con sus cabeceras de cache. */
  sessionReads: Array<{ url: string; sessionId: string; found: boolean }>;
  /** Revocaciones (`DELETE /public/site/preview/:sessionId`) con firma valida. */
  sessionDeletes: Array<{ sessionId: string; found: boolean }>;
  /** Si es verdadero, la revocacion responde 503 (para probar que "Salir" igual limpia). */
  setDeleteDown(down: boolean): void;
  /** Canjes que llegaron con firma valida (`POST /public/site/preview`), con el cuerpo recibido. */
  previewExchanges: Array<{ url: string; token: string | undefined }>;
  close(): Promise<void>;
}

export interface FakeListing {
  detail: PublicListingDetailDto;
  status: "published" | "paused" | "closed";
}

const TOLERANCE_SECONDS = 60;

export async function startFakeApi(options: {
  tenantId: string;
  siteApiKey: string;
  site: unknown;
}): Promise<FakeApi> {
  let site = options.site;
  let listings: FakeListing[] = [];
  let listingsDown = false;
  const hits = new Map<string, number>();
  const queries = new Map<string, string[]>();
  const rejected = { count: 0 };
  const seenNonces = new Set<string>();
  const previewTokens = new Map<string, { draft: unknown; used: boolean; expired: boolean }>();
  const previewExchanges: Array<{ url: string; token: string | undefined }> = [];
  const sessions = new Map<string, { draft: unknown; expired: boolean }>();
  const sessionReads: Array<{ url: string; sessionId: string; found: boolean }> = [];
  const sessionDeletes: Array<{ sessionId: string; found: boolean }> = [];
  let deleteDown = false;

  function authenticated(
    method: string,
    url: string,
    headers: Record<string, string | string[] | undefined>,
    body: string,
  ): boolean {
    const one = (name: string) =>
      typeof headers[name] === "string" ? (headers[name] as string) : undefined;
    const tenant = one("x-sp-tenant-id");
    const timestamp = one("x-sp-timestamp");
    const nonce = one("x-sp-nonce");
    const signature = one("x-sp-signature");
    if (!tenant || !timestamp || !nonce || !signature) return false;
    if (tenant.toLowerCase() !== options.tenantId.toLowerCase()) return false;
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(signature)) return false;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
    const stringToSign = [
      "SP-HMAC-V1",
      method.toUpperCase(),
      url,
      timestamp,
      nonce,
      tenant.toLowerCase(),
      createHash("sha256").update(body).digest("hex"),
    ].join("\n");
    const expected = createHmac("sha256", options.siteApiKey).update(stringToSign).digest();
    const given = Buffer.from(signature, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    if (seenNonces.has(nonce)) return false;
    seenNonces.add(nonce);
    return true;
  }

  /** Publicaciones `published` en el idioma pedido (solo las que tienen una alternativa en ese idioma). */
  const visible = (locale: string) =>
    listings
      .filter(
        (l) => l.status === "published" && l.detail.alternates.some((a) => a.locale === locale),
      )
      .map((l) => {
        const own = l.detail.alternates.find((a) => a.locale === locale)!;
        return { ...l.detail, locale: own.locale, slug: own.slug };
      });

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const url = req.url ?? "/";
      const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(payload));
      };
      if (!authenticated(req.method ?? "GET", url, req.headers, body)) {
        rejected.count += 1;
        send(401, { status: "fail", message: "No autorizado", code: "UNAUTHORIZED" });
        return;
      }
      const [path = url, query = ""] = url.split("?");
      hits.set(path, (hits.get(path) ?? 0) + 1);
      queries.set(path, [...(queries.get(path) ?? []), query]);
      const params = new URLSearchParams(query);
      const tagHeader = (kind: string) => ({
        "x-cache-tags": `tenant:${options.tenantId}:${kind}`,
      });
      const ok = (data: unknown, kind: string) =>
        send(200, { status: "success", data }, tagHeader(kind));

      if (path === "/api/v1/public/site") return ok(site, "site");

      const sessionRoute = /^\/api\/v1\/public\/site\/preview\/([A-Za-z0-9_-]+)$/.exec(path);
      if (sessionRoute && req.method === "DELETE") {
        const sessionId = sessionRoute[1] ?? "";
        if (deleteDown) return send(503, { status: "fail", code: "UNAVAILABLE" });
        const entry = sessions.get(sessionId);
        const found = entry !== undefined && !entry.expired;
        sessionDeletes.push({ sessionId, found });
        if (!found)
          return send(404, { status: "fail", message: "No encontrado", code: "NOT_FOUND" });
        sessions.delete(sessionId);
        res.writeHead(204);
        res.end();
        return;
      }

      if (sessionRoute && req.method === "GET") {
        const sessionId = sessionRoute[1] ?? "";
        const entry = sessions.get(sessionId);
        const found = entry !== undefined && !entry.expired;
        sessionReads.push({ url, sessionId, found });
        if (!found) {
          return send(404, { status: "fail", message: "No encontrado", code: "NOT_FOUND" });
        }
        return send(
          200,
          { status: "success", data: { ...(entry.draft as object), preview: true } },
          { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
        );
      }

      if (path === "/api/v1/public/site/preview" && req.method === "POST") {
        let token: string | undefined;
        try {
          const parsed = JSON.parse(body) as { token?: unknown };
          token = typeof parsed.token === "string" ? parsed.token : undefined;
        } catch {
          token = undefined;
        }
        previewExchanges.push({ url, token });
        const entry = token === undefined ? undefined : previewTokens.get(token);
        if (!entry || entry.used || entry.expired) {
          return send(401, { status: "fail", message: "No autorizado", code: "UNAUTHORIZED" });
        }
        entry.used = true;
        const sessionId = randomBytes(32).toString("base64url");
        sessions.set(sessionId, { draft: entry.draft, expired: false });
        return send(
          200,
          {
            status: "success",
            data: {
              ...(entry.draft as object),
              preview: true,
              sessionId,
              sessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
            },
          },
          { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow" },
        );
      }

      const isListingRoute =
        path.startsWith("/api/v1/public/listings") || path === "/api/v1/public/locations";
      if (isListingRoute && listingsDown) {
        return send(503, { status: "fail", message: "No disponible", code: "UNAVAILABLE" });
      }

      if (path === "/api/v1/public/listings") {
        const locale = params.get("locale") ?? "es";
        let items = visible(locale);
        if (params.get("featured") === "true") items = items.filter((l) => l.isFeatured);
        const operation = params.get("operation");
        if (operation) items = items.filter((l) => l.operation === operation);
        const type = params.get("propertyType");
        if (type) items = items.filter((l) => l.propertyType.slug === type);
        const pageSize = Number(params.get("pageSize") ?? 12);
        const page = Number(params.get("page") ?? 1);
        const total = items.length;
        return ok(
          {
            items: items.slice((page - 1) * pageSize, page * pageSize).map(toCard),
            page,
            pageSize,
            total,
            totalPages: Math.ceil(total / pageSize),
          },
          "listings",
        );
      }

      if (path === "/api/v1/public/listings/map") {
        const points = visible(params.get("locale") ?? "es").flatMap((l) =>
          l.location.geo
            ? [
                {
                  id: l.id,
                  operation: l.operation,
                  locale: l.locale,
                  slug: l.slug,
                  title: l.title,
                  price: l.price,
                  thumbnail: null,
                  geo:
                    l.location.precision === "approximate"
                      ? { precision: "approximate", ...l.location.geo, radiusMeters: 300 }
                      : { precision: "exact", ...l.location.geo },
                },
              ]
            : [],
        );
        return ok({ points, truncated: false }, "listings");
      }

      if (path === "/api/v1/public/locations") {
        const byLocality = new Map<string, { name: string; slug: string; count: number }>();
        for (const l of visible(params.get("locale") ?? "es")) {
          const ref = l.location.locality;
          if (!ref) continue;
          const entry = byLocality.get(ref.slug) ?? { ...ref, count: 0 };
          entry.count += 1;
          byLocality.set(ref.slug, entry);
        }
        return ok(
          {
            localities: [...byLocality.values()].map((l) => ({
              ...l,
              provinceName: "Entre Ríos",
              neighborhoods: [],
            })),
          },
          "locations",
        );
      }

      if (path === "/api/v1/public/amenities") {
        const bySlug = new Map<string, { name: string; slug: string }>();
        for (const l of visible(params.get("locale") ?? "es")) {
          for (const amenity of l.amenities) bySlug.set(amenity.slug, amenity);
        }
        const amenities = [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
        return ok({ amenities }, "listings");
      }

      if (path === "/api/v1/public/sitemap") {
        const published = listings.filter((l) => l.status === "published");
        return ok(
          {
            locales: (site as { locales: unknown }).locales,
            siteUpdatedAt: "2026-11-01T00:00:00.000Z",
            listings: published.map((l) => ({
              operation: l.detail.operation,
              updatedAt: l.detail.updatedAt,
              alternates: l.detail.alternates,
            })),
          },
          "sitemap",
        );
      }

      const detail = /^\/api\/v1\/public\/listings\/([a-z]{2})\/([a-z0-9-]+)$/.exec(path);
      if (detail) {
        const [, locale, slug] = detail;
        const found = listings.find((l) =>
          l.detail.alternates.some((a) => a.locale === locale && a.slug === slug),
        );
        if (found?.status === "published") {
          return ok({ ...found.detail, locale, slug }, "listings");
        }
        if (found?.status === "closed") {
          return send(
            410,
            { status: "fail", message: "No disponible", code: "LISTING_GONE" },
            tagHeader("listings"),
          );
        }
        return send(
          404,
          { status: "fail", message: "No encontrado", code: "NOT_FOUND" },
          tagHeader("listings"),
        );
      }

      send(404, { status: "fail", message: "No encontrado", code: "NOT_FOUND" });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    hits,
    queries,
    rejected,
    setSite(dto) {
      site = dto;
    },
    setListings(next) {
      listings = next;
    },
    setListingsDown(down) {
      listingsDown = down;
    },
    previewExchanges,
    sessionReads,
    sessionDeletes,
    setDeleteDown(down) {
      deleteDown = down;
    },
    expireSession(id) {
      const entry = sessions.get(id);
      if (entry) entry.expired = true;
    },
    sessionIds: () => [...sessions.keys()],
    issuePreviewToken(draft) {
      const token = `${randomBytes(30).toString("base64url")}.${randomBytes(32).toString("base64url")}`;
      previewTokens.set(token, { draft, used: false, expired: false });
      return token;
    },
    expireToken(token) {
      const entry = previewTokens.get(token);
      if (entry) entry.expired = true;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
