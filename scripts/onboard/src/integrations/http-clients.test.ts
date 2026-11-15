import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { IntegrationError } from "../errors.js";
import { signUploadParams, HttpCloudinaryStorage } from "./cloudinary.http.js";
import { HttpResendDomains } from "./resend.http.js";
import { HttpVercelClient } from "./vercel.http.js";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | FormData | null;
}

/** `fetch` de mentira: registra los pedidos y responde en orden. Ninguna prueba sale a la red. */
function fakeFetch(responses: { status: number; body?: unknown }[]) {
  const calls: Call[] = [];
  const impl = ((url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: (init.body ?? null) as string | FormData | null,
    });
    const next = responses.shift() ?? { status: 500 };
    return Promise.resolve(
      new Response(next.body === undefined ? null : JSON.stringify(next.body), {
        status: next.status,
      }),
    );
  }) as unknown as typeof fetch;
  return { impl, calls };
}

// Valores de prueba armados en runtime: no son credenciales.
const TOKEN = ["tok", "en", "de", "prueba"].join("-");

describe("HttpVercelClient", () => {
  const spec = {
    name: "smartprop-inmo",
    rootDirectory: "apps/site",
    productionBranch: "release" as const,
    ignoreCommand: "npx turbo-ignore @smartprop/site",
    gitRepo: "org/repo",
  };

  it("crea el proyecto si no existe (GET 404 -> POST)", async () => {
    const { impl, calls } = fakeFetch([{ status: 404 }, { status: 200, body: { id: "prj_1" } }]);
    const client = new HttpVercelClient({
      baseUrl: "http://fake/vercel",
      token: TOKEN,
      fetchImpl: impl,
    });
    expect(await client.ensureProject(spec)).toEqual({ id: "prj_1", created: true });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET http://fake/vercel/v9/projects/smartprop-inmo",
      "POST http://fake/vercel/v10/projects",
    ]);
    expect(JSON.parse(calls[1]!.body as string)).toMatchObject({
      name: "smartprop-inmo",
      rootDirectory: "apps/site",
      commandForIgnoringBuildStep: "npx turbo-ignore @smartprop/site",
      productionBranch: "release",
      gitRepository: { type: "github", repo: "org/repo" },
    });
  });

  it("si ya existe, converge su configuracion (PATCH) y no crea otro", async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { id: "prj_9" } },
      { status: 200, body: {} },
    ]);
    const client = new HttpVercelClient({
      baseUrl: "http://fake/vercel",
      token: TOKEN,
      fetchImpl: impl,
    });
    expect(await client.ensureProject(spec)).toEqual({ id: "prj_9", created: false });
    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
  });

  it("agrega teamId y el token solo en el header; un error no copia el cuerpo ni el token", async () => {
    const { impl, calls } = fakeFetch([
      { status: 403, body: { error: { message: `token ${TOKEN} invalido` } } },
    ]);
    const client = new HttpVercelClient({
      baseUrl: "http://fake/vercel",
      token: TOKEN,
      teamId: "team_1",
      fetchImpl: impl,
    });
    const error = await client
      .upsertEnvVars("prj_1", [{ key: "A", value: "v", type: "plain", target: ["production"] }])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IntegrationError);
    expect((error as IntegrationError).code).toBe("VERCEL_UNAUTHORIZED");
    expect((error as Error).message).not.toContain(TOKEN);
    expect(calls[0]!.url).toContain("teamId=team_1");
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(calls[0]!.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
  });

  it("un corte de red es VERCEL_UNREACHABLE, un 429 VERCEL_RATE_LIMITED", async () => {
    const down = new HttpVercelClient({
      baseUrl: "http://fake/vercel",
      token: TOKEN,
      fetchImpl: (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch,
    });
    await expect(down.getDeployment("dpl_1")).rejects.toMatchObject({ code: "VERCEL_UNREACHABLE" });
    const limited = new HttpVercelClient({
      baseUrl: "http://fake/vercel",
      token: TOKEN,
      fetchImpl: fakeFetch([{ status: 429 }]).impl,
    });
    await expect(limited.getDeployment("dpl_1")).rejects.toMatchObject({
      code: "VERCEL_RATE_LIMITED",
    });
  });
});

describe("HttpCloudinaryStorage", () => {
  it("firma la subida como Cloudinary: sha1 de los parametros ordenados + secreto", () => {
    const secret = ["s", "e", "c", "r", "e", "t"].join("");
    const expected = createHash("sha1")
      .update(`overwrite=false&public_id=smartprop/x/a&timestamp=1700000000${secret}`)
      .digest("hex");
    expect(
      signUploadParams(
        { timestamp: "1700000000", public_id: "smartprop/x/a", overwrite: "false" },
        secret,
      ),
    ).toBe(expected);
  });

  it("sube sin pisar y manda la firma, nunca el secreto", async () => {
    const secret = ["cs", "k".repeat(12)].join("-");
    const { impl, calls } = fakeFetch([{ status: 200, body: { public_id: "smartprop/x/a" } }]);
    const storage = new HttpCloudinaryStorage({
      baseUrl: "http://fake/cloudinary",
      cloudName: "nube",
      apiKey: "123456789012345",
      apiSecret: secret,
      fetchImpl: impl,
    });
    await storage.upload({
      publicId: "smartprop/x/a",
      bytes: new Uint8Array([1, 2, 3]),
      filename: "a.png",
    });
    const form = calls[0]!.body as FormData;
    expect(calls[0]!.url).toBe("http://fake/cloudinary/v1_1/nube/image/upload");
    expect(form.get("overwrite")).toBe("false");
    expect(form.get("public_id")).toBe("smartprop/x/a");
    expect(String(form.get("signature"))).toMatch(/^[0-9a-f]{40}$/);
    expect([...form.values()].map(String)).not.toContain(secret);
  });

  it("exists distingue 200 de 404 y usa HTTP Basic", async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: {} }, { status: 404 }]);
    const storage = new HttpCloudinaryStorage({
      baseUrl: "http://fake/cloudinary",
      cloudName: "nube",
      apiKey: "k",
      apiSecret: "s",
      fetchImpl: impl,
    });
    expect(await storage.exists("smartprop/x/a")).toBe(true);
    expect(await storage.exists("smartprop/x/b")).toBe(false);
    expect(calls[0]!.headers["authorization"]).toMatch(/^Basic /);
    expect(calls[0]!.url).toBe(
      "http://fake/cloudinary/v1_1/nube/resources/image/upload/smartprop/x/a",
    );
  });
});

describe("HttpResendDomains", () => {
  it("es solo lectura: GET /domains y traduce el estado", async () => {
    const { impl, calls } = fakeFetch([
      {
        status: 200,
        body: {
          data: [
            { name: "inmo.com.ar", status: "verified" },
            { name: "otra.com", status: "pending" },
          ],
        },
      },
      { status: 200, body: { data: [] } },
    ]);
    const resend = new HttpResendDomains({
      baseUrl: "http://fake/resend",
      apiKey: TOKEN,
      fetchImpl: impl,
    });
    expect(await resend.getStatus("inmo.com.ar")).toBe("verified");
    expect(await resend.getStatus("inmo.com.ar")).toBe("not_registered");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});
