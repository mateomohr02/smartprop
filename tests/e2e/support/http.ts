import { request as httpRequest } from "node:http";

export interface RawResponse {
  status: number;
  location: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * GET con un `Host` arbitrario (el navegador y `fetch` no dejan pisarlo). Sirve para probar el 301 al dominio canonico
 * (T15): el sitio de produccion recibe el pedido por la IP pero con el host de un `*.vercel.app` o de otro dominio.
 */
export function getWithHost(
  url: string,
  host: string,
  options: { method?: string } = {},
): Promise<RawResponse> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: options.method ?? "GET",
        headers: { host },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}
