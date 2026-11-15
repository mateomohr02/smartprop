import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import type { FakeApi } from "./fake-api";

/** Arnes comun de las pruebas de humo: levanta el sitio compilado contra la API falsa. */
export const SITE_DIR = fileURLToPath(new URL("..", import.meta.url));
export const NEXT_BIN = createRequire(import.meta.url).resolve("next/dist/bin/next");

export const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
export const OTHER_TENANT = "7a0d1c3e-2b4f-4a6c-8e9d-0f1a2b3c4d5e";
// Secretos aleatorios por corrida: nada que parezca una credencial en el repo.
export const SITE_API_KEY = randomBytes(24).toString("hex");
export const REVALIDATE_SECRET = randomBytes(24).toString("hex");
export const CANONICAL = "https://www.inmobiliaria-ejemplo.com.ar";

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export interface RunningSite {
  url: string;
  port: number;
  stop(): Promise<void>;
  log(): string;
}

export async function startSite(env: Record<string, string>, api: FakeApi): Promise<RunningSite> {
  const port = await freePort();
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    [NEXT_BIN, "start", "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: SITE_DIR,
      env: {
        PATH: process.env.PATH ?? "",
        SystemRoot: process.env.SystemRoot ?? "",
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        API_URL: api.url,
        TENANT_ID: TENANT,
        SITE_API_KEY,
        REVALIDATE_SECRET,
        NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${String(port)}`,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (output += d.toString()));

  const url = `http://127.0.0.1:${String(port)}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      // En produccion el host 127.0.0.1 redirige (301) al dominio canonico: eso tambien es "arriba".
      const probe = await fetch(`${url}/robots.txt`, { redirect: "manual" });
      if (probe.status === 200 || probe.status === 301) break;
    } catch {
      // todavia no escucha
    }
    if (Date.now() > deadline || child.exitCode !== null)
      throw new Error(`El sitio no arranco:\n${output}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    url,
    port,
    log: () => output,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}

export interface RawResponse {
  status: number;
  location: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** GET con `Host` arbitrario (fetch no deja pisarlo). */
export function getWithHost(
  port: number,
  path: string,
  host: string,
  extraHeaders: Record<string, string> = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, headers: { host, ...extraHeaders } },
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

export const revalidate = (
  site: RunningSite,
  tags: string[],
  headers: Record<string, string> = {},
) =>
  fetch(`${site.url}/api/revalidate`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${REVALIDATE_SECRET}`,
      "idempotency-key": `smoke-${String(Math.random()).slice(2)}`,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ tags }),
  });

export const siteHits = (api: FakeApi) => api.hits.get("/api/v1/public/site") ?? 0;
