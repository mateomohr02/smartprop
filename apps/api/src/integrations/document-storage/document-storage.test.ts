import { createHash } from "node:crypto";
import {
  DOCUMENT_LINK_TTL_SECONDS,
  MAX_DOCUMENT_BYTES,
  documentStorageKey,
} from "@smartprop/shared";
import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../shared/clock/index.js";
import {
  DocumentStorageError,
  FakeDocumentStorage,
  NotConfiguredDocumentStorage,
  R2DocumentStorage,
  STORAGE_NOT_CONFIGURED,
  createDocumentStorage,
  type DocumentStorage,
} from "./index.js";
import { amzDates, presignQuery } from "./sigv4.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "33333333-3333-4333-8333-333333333333";
const DOC = "22222222-2222-4222-8222-222222222222";
const KEY = documentStorageKey(TENANT_A, DOC);
const KEY_B = documentStorageKey(TENANT_B, DOC);
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const BUCKET = "smartprop-documents";
const ACCESS_KEY = "AKIAFAKEFAKEFAKE";
/** Valor de prueba armado en runtime (no es un secreto real). */
const SECRET = ["secreto", "de", "prueba", "r2"].join("-");
const PDF = Buffer.from("%PDF-1.7 contenido de prueba");
const START = "2026-11-27T12:00:00.123Z";

interface Download {
  body: Buffer;
  contentType: string;
  contentDisposition: string;
}
interface Harness {
  storage: DocumentStorage;
  clock: FakeClock;
  /** "Descarga" de la prueba: verifica la URL firmada contra el reloj; `null` si no vale. */
  download: (url: string) => Download | null;
  /** Simula una caida del proveedor. */
  setUnavailable: (value: boolean) => void;
}

/** Servidor S3 simulado en memoria: guarda objetos y verifica la firma de la cabecera y del cuerpo. */
function simulatedR2(clock: FakeClock) {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  let down = false;
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    requests.push({ url: href, init: init ?? {} });
    if (down) return Promise.reject(new TypeError("fetch failed"));
    const path = decodeURIComponent(new URL(href).pathname);
    const objectKey = path.replace(`/${BUCKET}/`, "");
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      new RegExp(`^AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/\\d{8}/auto/s3/aws4_request, `),
    );
    switch (init?.method) {
      case "PUT": {
        const body = Buffer.from(init.body as Uint8Array);
        expect(headers["x-amz-content-sha256"]).toBe(
          createHash("sha256").update(body).digest("hex"),
        );
        objects.set(objectKey, { body, contentType: headers["content-type"] ?? "" });
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      case "GET": {
        const found = objects.get(objectKey);
        return Promise.resolve(
          found
            ? new Response(new Uint8Array(found.body), { status: 200 })
            : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 }),
        );
      }
      case "DELETE":
        objects.delete(objectKey);
        return Promise.resolve(new Response(null, { status: 204 }));
      default:
        return Promise.resolve(new Response(null, { status: 405 }));
    }
  });
  const storage = new R2DocumentStorage({
    accountId: ACCOUNT,
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    bucket: BUCKET,
    clock,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  const download = (url: string): Download | null => {
    const parsed = new URL(url);
    const query = [...parsed.searchParams.entries()].filter(([k]) => k !== "X-Amz-Signature");
    const given = parsed.searchParams.get("X-Amz-Signature");
    const date = parsed.searchParams.get("X-Amz-Date") ?? "";
    const issued = new Date(
      `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(9, 11)}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`,
    );
    const expires = Number(parsed.searchParams.get("X-Amz-Expires"));
    const recomputed = presignQuery({
      method: "GET",
      host: parsed.host,
      path: decodeURIComponent(parsed.pathname),
      query: query.filter(([k]) => !k.startsWith("X-Amz-")),
      expiresInSeconds: expires,
      region: "auto",
      service: "s3",
      credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET },
      date: issued,
    });
    if (!recomputed.endsWith(`X-Amz-Signature=${given}`)) return null;
    if (issued.getTime() + expires * 1000 < clock.now().getTime()) return null;
    const found = objects.get(decodeURIComponent(parsed.pathname).replace(`/${BUCKET}/`, ""));
    if (!found) return null;
    return {
      body: found.body,
      contentType: parsed.searchParams.get("response-content-type") ?? "",
      contentDisposition: parsed.searchParams.get("response-content-disposition") ?? "",
    };
  };
  return {
    storage,
    objects,
    requests,
    fetchImpl,
    download,
    setUnavailable: (v: boolean) => {
      down = v;
    },
  };
}

const implementations: Array<{ name: string; make: () => Harness }> = [
  {
    name: "FakeDocumentStorage",
    make: () => {
      const clock = new FakeClock(START);
      const fake = new FakeDocumentStorage(clock);
      return {
        storage: fake,
        clock,
        download: (url) => fake.fetch(url),
        setUnavailable: (v) => {
          fake.unavailable = v;
        },
      };
    },
  },
  {
    name: "R2DocumentStorage (S3 simulado, sin red)",
    make: () => {
      const clock = new FakeClock(START);
      const sim = simulatedR2(clock);
      return {
        storage: sim.storage,
        clock,
        download: sim.download,
        setUnavailable: sim.setUnavailable,
      };
    },
  },
];

describe.each(implementations)("contrato de DocumentStorage: $name", ({ make }) => {
  const inSeconds = (clock: FakeClock, s: number) => new Date(clock.now().getTime() + s * 1000);
  const opts = { fileName: "Contrato ñandú.pdf", contentType: "application/pdf" };

  it("guarda, lee y borra; borrar uno que no existe no es un error", async () => {
    const { storage } = make();
    await storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    expect((await storage.get(TENANT_A, KEY)).equals(PDF)).toBe(true);
    await storage.delete(TENANT_A, KEY);
    await expect(storage.get(TENANT_A, KEY)).rejects.toMatchObject({ code: "not_found" });
    await expect(storage.delete(TENANT_A, KEY)).resolves.toBeUndefined();
  });

  it("URL firmada: https, entrega con vencimiento exacto y fuerza la descarga (SEC-24)", async () => {
    const { storage, clock, download } = make();
    await storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const url = await storage.signedDownloadUrl(
      TENANT_A,
      KEY,
      inSeconds(clock, DOCUMENT_LINK_TTL_SECONDS),
      opts,
    );
    expect(url.startsWith("https://")).toBe(true);
    expect(url).not.toContain(SECRET);
    const first = download(url);
    expect(first?.body.equals(PDF)).toBe(true);
    expect(first?.contentType).toBe("application/pdf");
    expect(first?.contentDisposition).toMatch(/^attachment; filename="[^"]*"; filename\*=UTF-8''/);
    expect(first?.contentDisposition).toContain("Contrato%20%C3%B1and%C3%BA.pdf");
    // Hasta el segundo 300 vale; pasado el vencimiento, no.
    clock.advance(DOCUMENT_LINK_TTL_SECONDS * 1000 - 500);
    expect(download(url)).not.toBeNull();
    clock.advance(1_000);
    expect(download(url)).toBeNull();
  });

  it("una URL con la firma o los datos alterados no entrega nada", async () => {
    const { storage, clock, download } = make();
    await storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const url = await storage.signedDownloadUrl(TENANT_A, KEY, inSeconds(clock, 60), opts);
    // La firma es el ultimo parametro de ambas URLs.
    const lastHex = url.slice(-1);
    const badSignature = url.slice(0, -1) + (lastHex === "0" ? "1" : "0");
    expect(download(badSignature)).toBeNull();
    expect(download(url.replace("application%2Fpdf", "image%2Fpng"))).toBeNull();
    // Alargar el vencimiento a mano tampoco sirve.
    expect(
      download(url.replace(/(expires=|Expires=)\d+/i, (_m, p: string) => `${p}3000`)),
    ).toBeNull();
    expect(download(url)).not.toBeNull();
  });

  it("el vencimiento no puede pasar de 5 minutos ni estar en el pasado", async () => {
    const { storage, clock } = make();
    for (const expiresAt of [
      inSeconds(clock, DOCUMENT_LINK_TTL_SECONDS + 1),
      inSeconds(clock, 3600),
      clock.now(),
      inSeconds(clock, -10),
      new Date(Number.NaN),
    ]) {
      await expect(storage.signedDownloadUrl(TENANT_A, KEY, expiresAt, opts)).rejects.toMatchObject(
        { code: "rejected" },
      );
    }
    await expect(
      storage.signedDownloadUrl(TENANT_A, KEY, inSeconds(clock, DOCUMENT_LINK_TTL_SECONDS), opts),
    ).resolves.toEqual(expect.any(String));
  });

  it("una clave de otro tenant se rechaza en toda operacion, sin tocar al proveedor (SEC-25)", async () => {
    const { storage, clock } = make();
    await storage.put(TENANT_B, { key: KEY_B, body: PDF, contentType: "application/pdf" });
    const bad = [
      KEY_B,
      "",
      `tenants/${TENANT_A}/documents/../documents/${DOC}`,
      `tenants/${TENANT_A}/documents/${DOC}/x`,
      `tenants/${TENANT_A}/properties/${DOC}`,
      `https://evil.test/${KEY}`,
      KEY.toUpperCase().replace("TENANTS", "tenants").replace("DOCUMENTS", "documents") + "x",
    ];
    for (const key of bad) {
      const failures = [
        storage.put(TENANT_A, { key, body: PDF, contentType: "application/pdf" }),
        storage.get(TENANT_A, key),
        storage.signedDownloadUrl(TENANT_A, key, inSeconds(clock, 60), opts),
        storage.delete(TENANT_A, key),
      ];
      for (const failure of failures) {
        const error = await failure.then(
          () => null,
          (e: unknown) => e as DocumentStorageError,
        );
        expect(error, key).toBeInstanceOf(DocumentStorageError);
        expect(error?.code).toBe("rejected");
        expect(error?.message).not.toContain(TENANT_B);
        expect(error?.message).not.toContain(DOC);
      }
    }
    // El objeto de B sigue ahi y A no pudo borrarlo.
    expect((await storage.get(TENANT_B, KEY_B)).equals(PDF)).toBe(true);
  });

  it("tamano maximo: 10 MB entran, un byte mas no (SEC-26)", async () => {
    const { storage } = make();
    const atLimit = Buffer.alloc(MAX_DOCUMENT_BYTES, 0x25);
    await storage.put(TENANT_A, { key: KEY, body: atLimit, contentType: "application/pdf" });
    await storage.delete(TENANT_A, KEY);
    await expect(
      storage.put(TENANT_A, {
        key: KEY,
        body: Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x25),
        contentType: "application/pdf",
      }),
    ).rejects.toMatchObject({ code: "rejected" });
    await expect(storage.get(TENANT_A, KEY)).rejects.toMatchObject({ code: "not_found" });
  });

  it("solo PDF, JPEG y PNG; cuerpo vacio y nombre invalido se rechazan", async () => {
    const { storage, clock } = make();
    for (const contentType of ["text/html", "application/zip", "image/svg+xml", ""]) {
      await expect(
        storage.put(TENANT_A, { key: KEY, body: PDF, contentType }),
      ).rejects.toMatchObject({ code: "rejected" });
      await expect(
        storage.signedDownloadUrl(TENANT_A, KEY, inSeconds(clock, 60), {
          fileName: "a.pdf",
          contentType,
        }),
      ).rejects.toMatchObject({ code: "rejected" });
    }
    await expect(
      storage.put(TENANT_A, { key: KEY, body: Buffer.alloc(0), contentType: "application/pdf" }),
    ).rejects.toMatchObject({ code: "rejected" });
    for (const contentType of ["image/jpeg", "image/png"]) {
      await storage.put(TENANT_A, { key: KEY, body: Buffer.from([0xff, 0xd8, 0xff]), contentType });
    }
  });

  it("el nombre de descarga se sanea: sin comillas, barras ni saltos de linea en la cabecera", async () => {
    const { storage, clock, download } = make();
    await storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const url = await storage.signedDownloadUrl(TENANT_A, KEY, inSeconds(clock, 60), {
      fileName: '../a"b\r\nSet-Cookie: x.pdf',
      contentType: "application/pdf",
    });
    const disposition = download(url)?.contentDisposition ?? "";
    expect(disposition).toMatch(
      /^attachment; filename="[A-Za-z0-9._ -]*"; filename\*=UTF-8''[A-Za-z0-9%._~-]*$/,
    );
  });

  it("una caida del proveedor es `unavailable` y los errores no llevan clave ni secretos", async () => {
    const { storage, clock, setUnavailable } = make();
    await storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    setUnavailable(true);
    const calls = [
      storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" }),
      storage.get(TENANT_A, KEY),
      storage.delete(TENANT_A, KEY),
    ];
    for (const call of calls) {
      const error = (await call.then(
        () => null,
        (e: unknown) => e,
      )) as DocumentStorageError;
      expect(error.code).toBe("unavailable");
      expect(error.message).not.toContain(DOC);
      expect(error.message).not.toContain(SECRET);
    }
    void clock;
  });
});

describe("R2DocumentStorage: forma de los pedidos", () => {
  it("PUT firmado al bucket privado: ruta, cabeceras y sin secreto", async () => {
    const clock = new FakeClock(START);
    const sim = simulatedR2(clock);
    await sim.storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const [{ url, init }] = sim.requests as [{ url: string; init: RequestInit }];
    expect(url).toBe(`https://${ACCOUNT}.r2.cloudflarestorage.com/${BUCKET}/${KEY}`);
    expect(init.method).toBe("PUT");
    expect(init.redirect).toBe("error");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toContain(
      `Credential=${ACCESS_KEY}/20261127/auto/s3/aws4_request`,
    );
    expect(headers.authorization).toContain(
      "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date",
    );
    expect(headers["x-amz-date"]).toBe("20261127T120000Z");
    expect(JSON.stringify(headers)).not.toContain(SECRET);
  });

  it("la firma del PUT coincide con la que calcularia el servidor", async () => {
    const clock = new FakeClock(START);
    const sim = simulatedR2(clock);
    await sim.storage.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const headers = (sim.requests[0]?.init.headers ?? {}) as Record<string, string>;
    const { sign, sha256Hex } = await import("./sigv4.js");
    const expected = sign({
      method: "PUT",
      path: `/${BUCKET}/${KEY}`,
      headers: {
        host: `${ACCOUNT}.r2.cloudflarestorage.com`,
        "x-amz-content-sha256": sha256Hex(PDF),
        "x-amz-date": amzDates(clock.now()).amzDate,
        "content-type": "application/pdf",
      },
      payloadHash: sha256Hex(PDF),
      region: "auto",
      service: "s3",
      credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET },
      date: clock.now(),
    }).signature;
    expect(headers.authorization).toContain(`Signature=${expected}`);
  });

  it("la URL prefirmada fija 5 minutos, `attachment` y el tipo guardado", async () => {
    const clock = new FakeClock(START);
    const sim = simulatedR2(clock);
    const url = new URL(
      await sim.storage.signedDownloadUrl(TENANT_A, KEY, new Date("2026-11-27T12:05:00Z"), {
        fileName: "recibo.pdf",
        contentType: "application/pdf",
      }),
    );
    expect(url.origin + url.pathname).toBe(
      `https://${ACCOUNT}.r2.cloudflarestorage.com/${BUCKET}/${KEY}`,
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261127T120000Z");
    expect(url.searchParams.get("response-content-disposition")).toMatch(/^attachment;/);
    expect(url.searchParams.get("response-content-type")).toBe("application/pdf");
    expect(url.href).not.toContain(SECRET);
    expect(sim.fetchImpl).not.toHaveBeenCalled();
  });

  it("mapea los estados del proveedor sin filtrar el cuerpo de la respuesta", async () => {
    const make = (status: number, body = "detalle interno con clave y datos") =>
      new R2DocumentStorage({
        accountId: ACCOUNT,
        accessKeyId: ACCESS_KEY,
        secretAccessKey: SECRET,
        bucket: BUCKET,
        fetchImpl: vi
          .fn()
          .mockResolvedValue(new Response(body, { status })) as unknown as typeof fetch,
      });
    const put = (s: DocumentStorage) =>
      s.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    await expect(put(make(403))).rejects.toMatchObject({ code: "rejected" });
    await expect(put(make(400))).rejects.toMatchObject({ code: "rejected" });
    await expect(put(make(429))).rejects.toMatchObject({ code: "unavailable" });
    await expect(put(make(503))).rejects.toMatchObject({ code: "unavailable" });
    await expect(make(404).get(TENANT_A, KEY)).rejects.toMatchObject({ code: "not_found" });
    await expect(make(500).delete(TENANT_A, KEY)).rejects.toMatchObject({ code: "unavailable" });
    await expect(make(404).delete(TENANT_A, KEY)).resolves.toBeUndefined();
    const error = (await put(make(403)).then(
      () => null,
      (e: unknown) => e,
    )) as Error;
    expect(error.message).not.toContain("detalle");
  });

  it("un objeto que supera el tope al leerlo se rechaza", async () => {
    const big = new Response(Buffer.alloc(MAX_DOCUMENT_BYTES + 1), {
      status: 200,
      headers: { "content-length": String(MAX_DOCUMENT_BYTES + 1) },
    });
    const storage = new R2DocumentStorage({
      accountId: ACCOUNT,
      accessKeyId: ACCESS_KEY,
      secretAccessKey: SECRET,
      bucket: BUCKET,
      fetchImpl: vi.fn().mockResolvedValue(big) as unknown as typeof fetch,
    });
    await expect(storage.get(TENANT_A, KEY)).rejects.toMatchObject({ code: "rejected" });
  });

  it("rechaza una cuenta o un bucket con forma de host o ruta", () => {
    const base = { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET };
    expect(
      () => new R2DocumentStorage({ ...base, accountId: "evil.test/x", bucket: BUCKET }),
    ).toThrow(DocumentStorageError);
    expect(() => new R2DocumentStorage({ ...base, accountId: ACCOUNT, bucket: "../otro" })).toThrow(
      DocumentStorageError,
    );
  });
});

describe("FakeDocumentStorage: firma verificable", () => {
  it("la URL de otro almacen falso o de otro origen no se acepta", async () => {
    const clock = new FakeClock(START);
    const a = new FakeDocumentStorage(clock);
    const b = new FakeDocumentStorage(clock);
    const opts = { fileName: "a.pdf", contentType: "application/pdf" };
    await a.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    await b.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    const url = await a.signedDownloadUrl(
      TENANT_A,
      KEY,
      new Date(clock.now().getTime() + 60_000),
      opts,
    );
    expect(a.fetch(url)).not.toBeNull();
    expect(b.fetch(url)).toBeNull();
    expect(a.fetch(url.replace("fake-r2.test", "evil.test"))).toBeNull();
    expect(a.fetch("no es una url")).toBeNull();
  });

  it("reset limpia archivos, llamadas y la caida simulada", async () => {
    const fake = new FakeDocumentStorage();
    await fake.put(TENANT_A, { key: KEY, body: PDF, contentType: "application/pdf" });
    fake.unavailable = true;
    fake.reset();
    expect(fake.files.size).toBe(0);
    expect(fake.calls).toHaveLength(0);
    expect(fake.unavailable).toBe(false);
  });
});

describe("no configurado y fabrica", () => {
  it("toda operacion falla con STORAGE_NOT_CONFIGURED sin lanzar al construirlo", async () => {
    const storage = new NotConfiguredDocumentStorage();
    const calls = [storage.put(), storage.get(), storage.signedDownloadUrl(), storage.delete()];
    for (const call of calls) {
      await expect(call).rejects.toMatchObject({
        code: "not_configured",
        message: STORAGE_NOT_CONFIGURED,
      });
    }
  });

  const credentials = {
    accountId: ACCOUNT,
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    bucket: BUCKET,
  };

  it("con credenciales: la real; sin ellas: falso en test y no configurado en el resto", () => {
    for (const nodeEnv of ["test", "development", "production"] as const) {
      expect(createDocumentStorage(credentials, { nodeEnv })).toBeInstanceOf(R2DocumentStorage);
    }
    expect(createDocumentStorage(undefined, { nodeEnv: "test" })).toBeInstanceOf(
      FakeDocumentStorage,
    );
    for (const nodeEnv of ["development", "production"] as const) {
      expect(createDocumentStorage(undefined, { nodeEnv })).toBeInstanceOf(
        NotConfiguredDocumentStorage,
      );
    }
  });
});
