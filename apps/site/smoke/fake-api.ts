import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * API falsa para la prueba de humo del sitio. Verifica la firma HMAC `SP-HMAC-V1` con su PROPIA implementacion
 * (escrita desde la especificacion del protocolo, no importada del sitio), el tiempo y que el nonce no se repita,
 * y sirve `GET /api/v1/public/site`. Cuenta los pedidos para comprobar que ISR evita volver a llamar a la API.
 */
export interface FakeApi {
  url: string;
  /** Pedidos autenticados por ruta (sin query). */
  hits: Map<string, number>;
  /** Pedidos rechazados por firma, tiempo o nonce. */
  rejected: { count: number };
  setSite(dto: unknown): void;
  close(): Promise<void>;
}

const TOLERANCE_SECONDS = 60;

export async function startFakeApi(options: {
  tenantId: string;
  siteApiKey: string;
  site: unknown;
}): Promise<FakeApi> {
  let site = options.site;
  const hits = new Map<string, number>();
  const rejected = { count: 0 };
  const seenNonces = new Set<string>();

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

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const url = req.url ?? "/";
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (!authenticated(req.method ?? "GET", url, req.headers, body)) {
        rejected.count += 1;
        send(401, { status: "fail", message: "No autorizado", code: "UNAUTHORIZED" });
        return;
      }
      const path = url.split("?")[0] ?? url;
      hits.set(path, (hits.get(path) ?? 0) + 1);
      if (path === "/api/v1/public/site") send(200, { status: "success", data: site });
      else send(404, { status: "fail", message: "No encontrado", code: "NOT_FOUND" });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    hits,
    rejected,
    setSite(dto) {
      site = dto;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
