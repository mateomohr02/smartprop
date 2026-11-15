import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { parseAddress } from "./routes/resend.js";
import { TEST_KEYS } from "./services.js";
import { signCloudinaryParams, verifyMercadoPagoSignature } from "./signing.js";
import { FakeState } from "./state.js";

const AUTH = { Authorization: "Bearer test-token" };
let state: FakeState;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  state = new FakeState();
  app = createApp(state);
});

describe("health and unknown routes", () => {
  it("answers /health", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
  it("404s unknown paths", async () => {
    expect((await request(app).get("/nope")).status).toBe(404);
  });
});

describe("mercadopago", () => {
  const preapproval = {
    reason: "SmartProp Premium",
    payer_email: "owner@example.com",
    external_reference: "tenant-a",
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 5000000,
      currency_id: "ARS",
    },
  };

  it("requires a bearer token", async () => {
    expect((await request(app).post("/mercadopago/preapproval").send(preapproval)).status).toBe(
      401,
    );
  });

  it("creates, fetches and updates a subscription", async () => {
    const created = await request(app).post("/mercadopago/preapproval").set(AUTH).send(preapproval);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: "mp_pre_1",
      status: "pending",
      external_reference: "tenant-a",
    });

    const put = await request(app)
      .put("/mercadopago/preapproval/mp_pre_1")
      .set(AUTH)
      .send({ status: "authorized" });
    expect(put.body.status).toBe("authorized");
    const got = await request(app).get("/mercadopago/preapproval/mp_pre_1").set(AUTH);
    expect(got.body.status).toBe("authorized");
  });

  it("validates the create body, status values and unknown ids", async () => {
    expect((await request(app).post("/mercadopago/preapproval").set(AUTH).send({})).status).toBe(
      400,
    );
    await request(app).post("/mercadopago/preapproval").set(AUTH).send(preapproval);
    expect(
      (
        await request(app)
          .put("/mercadopago/preapproval/mp_pre_1")
          .set(AUTH)
          .send({ status: "bogus" })
      ).status,
    ).toBe(400);
    expect((await request(app).get("/mercadopago/preapproval/x").set(AUTH)).status).toBe(404);
    expect((await request(app).put("/mercadopago/preapproval/x").set(AUTH).send({})).status).toBe(
      404,
    );
  });

  it("creates payments from control and serves them by id", async () => {
    await request(app).post("/mercadopago/preapproval").set(AUTH).send(preapproval);
    const pay = await request(app)
      .post("/__control/mercadopago/payments")
      .send({ preapprovalId: "mp_pre_1", status: "approved", amount: 5000000 });
    expect(pay.status).toBe(201);
    const got = await request(app).get(`/mercadopago/v1/payments/${pay.body.id}`).set(AUTH);
    expect(got.body).toMatchObject({
      status: "approved",
      preapproval_id: "mp_pre_1",
      currency_id: "ARS",
    });
    expect((await request(app).get("/mercadopago/v1/payments/zzz").set(AUTH)).status).toBe(404);
    expect(
      (await request(app).post("/__control/mercadopago/payments").send({ preapprovalId: "nope" }))
        .status,
    ).toBe(400);
  });

  it("issues a webhook signed with the fixed test key (and a bad one on demand)", async () => {
    const ok = await request(app).post("/__control/mercadopago/webhook").send({ dataId: "42" });
    expect(ok.body.delivered).toBe(false);
    expect(ok.body.body.data.id).toBe("42");
    expect(
      verifyMercadoPagoSignature(
        TEST_KEYS.mercadopagoWebhookSecret,
        ok.body.headers["x-signature"],
        "42",
        ok.body.headers["x-request-id"],
      ),
    ).toBe(true);

    const bad = await request(app)
      .post("/__control/mercadopago/webhook")
      .send({ dataId: "42", invalidSignature: true });
    expect(
      verifyMercadoPagoSignature(
        TEST_KEYS.mercadopagoWebhookSecret,
        bad.body.headers["x-signature"],
        "42",
        bad.body.headers["x-request-id"],
      ),
    ).toBe(false);
    expect((await request(app).post("/__control/mercadopago/webhook").send({})).status).toBe(400);
  });

  it("delivers the webhook to a url and records the failure when unreachable", async () => {
    const res = await request(app)
      .post("/__control/mercadopago/webhook")
      .send({ dataId: "7", url: "http://127.0.0.1:1/hook" });
    expect(res.body.delivered).toBe(false);
    expect(res.body.error).toBeTruthy();
    const inspect = await request(app).get("/__inspect/mercadopago");
    expect(inspect.body.webhooks).toHaveLength(1);
  });
});

describe("webhook delivery url restrictions", () => {
  const post = (url: string) =>
    request(app).post("/__control/mercadopago/webhook").send({ dataId: "1", url });

  it.each([
    "http://example.com/hook",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/hook",
    "https://api.mercadopago.com/hook",
    "http://localhost.evil.com/hook",
    "http://127.0.0.1.evil.com/hook",
    "http://user:pass@localhost/hook",
    "file:///etc/passwd",
    "ftp://localhost/hook",
    "not a url",
  ])("rejects %s without attempting delivery", async (url) => {
    const res = await post(url);
    expect(res.status).toBe(400);
    expect(state.mpWebhooks).toHaveLength(0);
  });

  it.each([
    "http://localhost:1/hook",
    "http://127.0.0.1:1/hook",
    "http://[::1]:1/hook",
    "http://host.docker.internal:1/hook",
    "http://api:1/hook",
  ])("accepts %s (delivery fails, but it is attempted and recorded)", async (url) => {
    const res = await post(url);
    expect(res.status).toBe(200);
    expect(state.mpWebhooks).toHaveLength(1);
  });
});

describe("body parsers", () => {
  it("does not parse urlencoded bodies outside cloudinary", async () => {
    const res = await request(app)
      .post("/__control/mercadopago/webhook")
      .type("form")
      .send({ dataId: "42" });
    expect(res.status).toBe(400);
  });

  it("still parses urlencoded bodies on the cloudinary upload route", async () => {
    const params = { folder: "tenants/a", timestamp: "1700000000" };
    const res = await request(app)
      .post(`/cloudinary/v1_1/${TEST_KEYS.cloudinaryCloudName}/image/upload`)
      .type("form")
      .send({
        ...params,
        api_key: TEST_KEYS.cloudinaryApiKey,
        signature: signCloudinaryParams(params, TEST_KEYS.cloudinaryApiSecret),
        file: "data:image/png;base64,AAAA",
      });
    expect(res.status).toBe(200);
  });
});

describe("vercel", () => {
  it("runs the onboarding flow: project, env, domain, verify, deploy, rollback", async () => {
    const project = await request(app)
      .post("/vercel/v10/projects")
      .set(AUTH)
      .send({ name: "alfa-site" });
    expect(project.status).toBe(200);
    const id = project.body.id as string;
    expect(
      (await request(app).post("/vercel/v10/projects").set(AUTH).send({ name: "alfa-site" }))
        .status,
    ).toBe(409);
    expect((await request(app).post("/vercel/v10/projects").set(AUTH).send({})).status).toBe(400);
    expect((await request(app).get(`/vercel/v9/projects/${id}`).set(AUTH)).body.name).toBe(
      "alfa-site",
    );

    expect(
      (
        await request(app)
          .post(`/vercel/v10/projects/${id}/env`)
          .set(AUTH)
          .send({ key: "TENANT_ID", value: "a" })
      ).status,
    ).toBe(201);
    expect(
      (await request(app).post(`/vercel/v10/projects/${id}/env`).set(AUTH).send({})).status,
    ).toBe(400);

    const dom = await request(app)
      .post(`/vercel/v10/projects/${id}/domains`)
      .set(AUTH)
      .send({ name: "alfa.example.com" });
    expect(dom.body.verified).toBe(false);
    expect(
      (
        await request(app)
          .post(`/vercel/v10/projects/${id}/domains`)
          .set(AUTH)
          .send({ name: "alfa.example.com" })
      ).status,
    ).toBe(409);
    await request(app).post(`/vercel/v9/projects/${id}/domains/alfa.example.com/verify`).set(AUTH);
    expect(
      (await request(app).get(`/vercel/v9/projects/${id}/domains/alfa.example.com`).set(AUTH)).body
        .verified,
    ).toBe(false);
    await request(app).post("/__control/vercel/domains/alfa.example.com/verified");
    expect(
      (await request(app).get(`/vercel/v9/projects/${id}/domains/alfa.example.com`).set(AUTH)).body
        .verified,
    ).toBe(true);

    const d1 = await request(app)
      .post("/vercel/v13/deployments")
      .set(AUTH)
      .send({ project: id, target: "production" });
    const d2 = await request(app)
      .post("/vercel/v13/deployments")
      .set(AUTH)
      .send({ name: "alfa-site", target: "production" });
    expect(
      (await request(app).get(`/vercel/v13/deployments/${d2.body.id}`).set(AUTH)).body.readyState,
    ).toBe("READY");
    const rb = await request(app)
      .post(`/vercel/v9/projects/${id}/rollback/${d1.body.id}`)
      .set(AUTH);
    expect(rb.body.productionDeploymentId).toBe(d1.body.id);
  });

  it("returns 404 for unknown resources", async () => {
    expect((await request(app).get("/vercel/v9/projects/x").set(AUTH)).status).toBe(404);
    expect(
      (await request(app).post("/vercel/v10/projects/x/env").set(AUTH).send({ key: "A" })).status,
    ).toBe(404);
    expect(
      (await request(app).post("/vercel/v10/projects/x/domains").set(AUTH).send({ name: "a.b" }))
        .status,
    ).toBe(404);
    expect((await request(app).get("/vercel/v13/deployments/x").set(AUTH)).status).toBe(404);
    expect((await request(app).post("/vercel/v13/deployments").set(AUTH).send({})).status).toBe(
      404,
    );
    expect((await request(app).post("/vercel/v9/projects/x/rollback/y").set(AUTH)).status).toBe(
      404,
    );
    expect((await request(app).post("/__control/vercel/domains/x/verified")).status).toBe(404);
  });
});

describe("cloudinary", () => {
  const params = { folder: "tenants/a", timestamp: "1700000000" };
  const signed = () => ({
    ...params,
    api_key: TEST_KEYS.cloudinaryApiKey,
    signature: signCloudinaryParams(params, TEST_KEYS.cloudinaryApiSecret),
  });
  const url = `/cloudinary/v1_1/${TEST_KEYS.cloudinaryCloudName}/image/upload`;

  it("accepts a correctly signed multipart upload", async () => {
    const req = request(app).post(url);
    for (const [k, v] of Object.entries(signed())) req.field(k, v);
    const res = await req.attach("file", Buffer.from("fake-image-bytes"), "casa.png");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ format: "png", bytes: 16, resource_type: "image" });
    const inspect = await request(app).get("/__inspect/cloudinary");
    expect(inspect.body.uploads).toHaveLength(1);
    expect(inspect.body.uploads[0].folder).toBe("tenants/a");
  });

  it("deduces the format of a nameless file from its bytes, then from its Content-Type (panel uploads a Blob named `upload`)", async () => {
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(8),
    ]);
    const withFormats = {
      ...params,
      allowed_formats: "jpg,png,webp",
    };
    const sign = (p: Record<string, string>) => ({
      ...p,
      api_key: TEST_KEYS.cloudinaryApiKey,
      signature: signCloudinaryParams(p, TEST_KEYS.cloudinaryApiSecret),
    });
    const send = async (bytes: Buffer, contentType: string) => {
      const req = request(app).post(url);
      for (const [k, v] of Object.entries(sign(withFormats))) req.field(k, v);
      return req.attach("file", bytes, { filename: "upload", contentType });
    };
    // Bytes magicos: PNG aunque el Content-Type mienta.
    const byMagic = await send(png, "application/octet-stream");
    expect(byMagic.status).toBe(200);
    expect(byMagic.body.format).toBe("png");
    // Sin bytes reconocibles: manda el Content-Type de la parte.
    const byMime = await send(Buffer.from("no-magic-bytes-here"), "image/webp");
    expect(byMime.status).toBe(200);
    expect(byMime.body.format).toBe("webp");
    // Un formato no permitido (gif) se rechaza por `allowed_formats`, que va firmado.
    const gif = await send(Buffer.from("GIF89a-with-more-bytes"), "image/gif");
    expect(gif.status).toBe(400);
  });

  it("accepts a signed JSON upload with the file as a string", async () => {
    const res = await request(app)
      .post(url)
      .send({ ...signed(), file: "data:image/png;base64,AAAA" });
    expect(res.status).toBe(200);
  });

  it("rejects bad signature, bad key, missing fields, unknown cloud and missing file", async () => {
    expect(
      (
        await request(app)
          .post(url)
          .send({ ...signed(), signature: "bad", file: "x" })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(url)
          .send({ ...signed(), api_key: "nope", file: "x" })
      ).status,
    ).toBe(401);
    expect(
      (await request(app).post(url).send({ file: "x", api_key: TEST_KEYS.cloudinaryApiKey }))
        .status,
    ).toBe(400);
    expect(
      (await request(app).post("/cloudinary/v1_1/other/image/upload").send(signed())).status,
    ).toBe(404);
    expect((await request(app).post(url).send(signed())).status).toBe(400);
    const inspect = await request(app).get("/__inspect/cloudinary");
    expect(inspect.body.rejected).toHaveLength(5);
    expect(inspect.body.uploads).toHaveLength(0);
  });

  describe("restricciones firmadas, raw/auto y modo de carpetas (M3-04b)", () => {
    const base = `/cloudinary/v1_1/${TEST_KEYS.cloudinaryCloudName}`;
    /** Firma como la API de SmartProp: carpeta, timestamp y formatos permitidos. */
    const signedParams = {
      folder: "smartprop/t/properties/p",
      timestamp: "1700000000",
      allowed_formats: "jpg,png,webp",
    };
    const signature = signCloudinaryParams(signedParams, TEST_KEYS.cloudinaryApiSecret);
    const upload = (
      resourceType: string,
      file: string,
      overrides: Record<string, string> = {},
      omit: string[] = [],
    ) => {
      const fields: Record<string, string> = {
        ...signedParams,
        api_key: TEST_KEYS.cloudinaryApiKey,
        signature,
        ...overrides,
      };
      for (const key of omit) delete fields[key];
      const req = request(app).post(`${base}/${resourceType}/upload`);
      for (const [k, v] of Object.entries(fields)) req.field(k, v);
      return req.attach("file", Buffer.from("contenido"), file);
    };

    it("la firma con allowed_formats acepta un jpg en image", async () => {
      const res = await upload("image", "casa.jpg");
      expect(res.status).toBe(200);
      expect(res.body.public_id).toMatch(/^smartprop\/t\/properties\/p\/[a-f0-9]{20}$/);
    });

    it("reusar la firma en /raw/upload o /auto/upload con un html, svg o exe falla (formato no permitido)", async () => {
      for (const type of ["raw", "auto", "image"]) {
        for (const file of ["pagina.html", "dibujo.svg", "programa.exe"]) {
          const res = await upload(type, file);
          expect(res.status, `${type} ${file}`).toBe(400);
          expect(res.body.error.message).toMatch(/not allowed/);
        }
      }
      const inspect = await request(app).get("/__inspect/cloudinary");
      expect(inspect.body.uploads).toHaveLength(0);
    });

    it("un video mp4 no entra por la firma de imagenes (mp4 no esta en allowed_formats)", async () => {
      expect((await upload("video", "tour.mp4")).status).toBe(400);
      expect((await upload("auto", "tour.mp4")).status).toBe(400);
    });

    it("la firma de video (mp4) en /image/upload con un mp4: image exige un archivo de imagen", async () => {
      const params = { ...signedParams, allowed_formats: "mp4" };
      const res = await request(app)
        .post(`${base}/image/upload`)
        .field("folder", params.folder)
        .field("timestamp", params.timestamp)
        .field("allowed_formats", "mp4")
        .field("api_key", TEST_KEYS.cloudinaryApiKey)
        .field("signature", signCloudinaryParams(params, TEST_KEYS.cloudinaryApiSecret))
        .attach("file", Buffer.from("v"), "tour.mp4");
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/Invalid image file/);
    });

    it("raw y auto: un jpg permitido entra; en auto queda como image y en raw como raw", async () => {
      const auto = await upload("auto", "casa.jpg");
      expect(auto.status).toBe(200);
      expect(auto.body.resource_type).toBe("image");
      const raw = await upload("raw", "casa.jpg");
      expect(raw.status).toBe(200);
      expect(raw.body.resource_type).toBe("raw");
    });

    it("cambiar o quitar un parametro firmado invalida la firma (folder, timestamp, allowed_formats)", async () => {
      for (const overrides of <Record<string, string>[]>[
        { folder: "smartprop/otro/properties/p" },
        { timestamp: "1700000001" },
        { allowed_formats: "jpg,png,webp,html" },
      ]) {
        const res = await upload("image", "casa.jpg", overrides);
        expect(res.status, JSON.stringify(overrides)).toBe(401);
        expect(res.body.error.message).toBe("Invalid Signature");
      }
      expect((await upload("image", "casa.jpg", {}, ["allowed_formats"])).status).toBe(401);
      expect((await upload("image", "casa.jpg", { public_id: "elegido" })).status).toBe(401);
    });

    it("modo de carpetas dinamico: el public_id NO lleva el prefijo (y el fake lo informa en asset_folder)", async () => {
      expect(
        (await request(app).post("/__control/cloudinary/folder-mode").send({ mode: "x" })).status,
      ).toBe(400);
      expect(
        (await request(app).post("/__control/cloudinary/folder-mode").send({ mode: "dynamic" }))
          .status,
      ).toBe(200);
      const res = await upload("image", "casa.jpg");
      expect(res.status).toBe(200);
      expect(res.body.public_id).toMatch(/^[a-f0-9]{20}$/);
      expect(res.body.asset_folder).toBe(signedParams.folder);
      const inspect = await request(app).get("/__inspect/cloudinary");
      expect(inspect.body.folderMode).toBe("dynamic");
      await request(app).post("/__control/cloudinary/folder-mode").send({ mode: "fixed" });
      const fixed = await upload("image", "casa.jpg");
      expect(fixed.body.public_id).toMatch(/^smartprop\/t\/properties\/p\//);
      expect(fixed.body.asset_folder).toBeUndefined();
    });
  });

  describe("Admin API y destroy (M3-04)", () => {
    const basic = `Basic ${Buffer.from(
      `${TEST_KEYS.cloudinaryApiKey}:${TEST_KEYS.cloudinaryApiSecret}`,
    ).toString("base64")}`;
    const base = `/cloudinary/v1_1/${TEST_KEYS.cloudinaryCloudName}`;
    const uploadOne = async (resourceType: "image" | "video", file: string) => {
      const req = request(app).post(`${base}/${resourceType}/upload`);
      for (const [k, v] of Object.entries(signed())) req.field(k, v);
      const res = await req.attach("file", Buffer.from("bytes-de-prueba"), file);
      expect(res.status).toBe(200);
      return res.body as { public_id: string; resource_type: string };
    };

    it("sin public_id genera un id aleatorio dentro de la carpeta firmada", async () => {
      const a = await uploadOne("image", "a.png");
      const b = await uploadOne("image", "b.png");
      expect(a.public_id).toMatch(/^tenants\/a\/[a-f0-9]{20}$/);
      expect(a.public_id).not.toBe(b.public_id);
    });

    it("acepta subidas de video y devuelve el tipo de recurso", async () => {
      const video = await uploadOne("video", "tour.mp4");
      expect(video.resource_type).toBe("video");
    });

    it("GET resources: devuelve formato, bytes y tipo; 404 si no existe o es de otro tipo", async () => {
      const up = await uploadOne("image", "casa.webp");
      const ok = await request(app)
        .get(`${base}/resources/image/upload/${up.public_id}`)
        .set("Authorization", basic);
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({
        public_id: up.public_id,
        format: "webp",
        bytes: 15,
        resource_type: "image",
        type: "upload",
      });
      const wrongType = await request(app)
        .get(`${base}/resources/video/upload/${up.public_id}`)
        .set("Authorization", basic);
      expect(wrongType.status).toBe(404);
      const missing = await request(app)
        .get(`${base}/resources/image/upload/tenants/a/no-existe`)
        .set("Authorization", basic);
      expect(missing.status).toBe(404);
      expect(missing.body.error.message).toMatch(/not found/i);
    });

    it("GET resources exige credenciales validas y la nube correcta", async () => {
      const url = `${base}/resources/image/upload/tenants/a/x`;
      expect((await request(app).get(url)).status).toBe(401);
      expect((await request(app).get(url).set("Authorization", "Basic AAAA")).status).toBe(401);
      expect(
        (
          await request(app)
            .get("/cloudinary/v1_1/otra/resources/image/upload/x")
            .set("Authorization", basic)
        ).status,
      ).toBe(404);
    });

    it("destroy firmado borra el recurso; repetirlo responde 'not found'; firma mala 401", async () => {
      const up = await uploadOne("image", "casa.png");
      const params = { public_id: up.public_id, timestamp: "1700000000", invalidate: "true" };
      const body = {
        ...params,
        api_key: TEST_KEYS.cloudinaryApiKey,
        signature: signCloudinaryParams(params, TEST_KEYS.cloudinaryApiSecret),
      };
      const first = await request(app).post(`${base}/image/destroy`).send(body);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ result: "ok" });
      const again = await request(app).post(`${base}/image/destroy`).send(body);
      expect(again.body).toEqual({ result: "not found" });
      const bad = await request(app)
        .post(`${base}/image/destroy`)
        .send({ ...body, signature: "mala" });
      expect(bad.status).toBe(401);
      const inspect = await request(app).get("/__inspect/cloudinary");
      expect(inspect.body.destroyed).toEqual([
        { public_id: up.public_id, resource_type: "image", result: "ok" },
        { public_id: up.public_id, resource_type: "image", result: "not found" },
      ]);
      const gone = await request(app)
        .get(`${base}/resources/image/upload/${up.public_id}`)
        .set("Authorization", basic);
      expect(gone.status).toBe(404);
    });
  });
});

describe("resend", () => {
  it("records sent emails and filters them by recipient", async () => {
    const send = await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .send({
        from: "avisos@alfa.example.com",
        to: ["owner@example.com"],
        subject: "Nueva consulta",
        html: "<p>hola</p>",
      });
    expect(send.status).toBe(200);
    expect(send.body.id).toBe("email_1");
    await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .send({ from: "a@b.c", to: "x@example.com", subject: "s" });
    const all = await request(app).get("/__inspect/resend/emails");
    expect(all.body.emails).toHaveLength(2);
    const filtered = await request(app)
      .get("/__inspect/resend/emails")
      .query({ to: "owner@example.com" });
    expect(filtered.body.emails).toHaveLength(1);
    expect(filtered.body.emails[0].from).toBe("avisos@alfa.example.com");
  });

  it("respects Idempotency-Key: same key and body returns the same id without a second email; another body is a 409", async () => {
    const body = { from: "a@b.co", to: ["x@example.com"], subject: "s", text: "hola" };
    const first = await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .set("Idempotency-Key", "k-1")
      .send(body);
    const again = await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .set("Idempotency-Key", "k-1")
      .send(body);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(state.emails).toHaveLength(1);
    const different = await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .set("Idempotency-Key", "k-1")
      .send({ ...body, text: "otro" });
    expect(different.status).toBe(409);
    expect(state.emails).toHaveLength(1);
    // Sin clave, cada envio cuenta.
    await request(app).post("/resend/emails").set(AUTH).send(body);
    await request(app).post("/resend/emails").set(AUTH).send(body);
    expect(state.emails).toHaveLength(3);
  });

  describe("relay to Mailpit", () => {
    const body = {
      from: '"Inmobiliaria Mohr" <consultas@mohr.example.com>',
      to: ["agente@example.com"],
      subject: "Nueva consulta",
      text: "Hola mundo",
      reply_to: "hola@mohr.example.com",
    };

    it("forwards each accepted email to POST <mailpit>/api/v1/send in Mailpit's format", async () => {
      const calls: { url: string; init: RequestInit }[] = [];
      const fetchImpl = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;
      const relayed = createApp(state, { mailpit: { url: "http://mailpit:8025/", fetchImpl } });
      const res = await request(relayed)
        .post("/resend/emails")
        .set(AUTH)
        .set("Idempotency-Key", "k-1")
        .send(body);
      expect(res.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe("http://mailpit:8025/api/v1/send");
      expect(calls[0]!.init.method).toBe("POST");
      expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
        From: { Email: "consultas@mohr.example.com", Name: "Inmobiliaria Mohr" },
        To: [{ Email: "agente@example.com" }],
        Subject: "Nueva consulta",
        Text: "Hola mundo",
        ReplyTo: [{ Email: "hola@mohr.example.com" }],
      });
      // Un reintento con la misma clave no vuelve a reenviar.
      await request(relayed)
        .post("/resend/emails")
        .set(AUTH)
        .set("Idempotency-Key", "k-1")
        .send(body);
      expect(calls).toHaveLength(1);
      expect(state.emails).toHaveLength(1);
    });

    it("answers 502 and records nothing when Mailpit is down, so a retry forwards it", async () => {
      let up = false;
      const fetchImpl = (async () => {
        if (!up) throw new Error("ECONNREFUSED");
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;
      const relayed = createApp(state, { mailpit: { url: "http://mailpit:8025", fetchImpl } });
      const down = await request(relayed)
        .post("/resend/emails")
        .set(AUTH)
        .set("Idempotency-Key", "k-2")
        .send(body);
      expect(down.status).toBe(502);
      expect(state.emails).toHaveLength(0);
      up = true;
      const retry = await request(relayed)
        .post("/resend/emails")
        .set(AUTH)
        .set("Idempotency-Key", "k-2")
        .send(body);
      expect(retry.status).toBe(200);
      expect(state.emails).toHaveLength(1);
    });

    it("answers 502 when Mailpit rejects the email", async () => {
      const fetchImpl = (async () =>
        new Response("{}", { status: 400 })) as unknown as typeof fetch;
      const relayed = createApp(state, { mailpit: { url: "http://mailpit:8025", fetchImpl } });
      expect((await request(relayed).post("/resend/emails").set(AUTH).send(body)).status).toBe(502);
    });

    it("parseAddress handles a bare address and a display name", () => {
      expect(parseAddress("a@b.co")).toEqual({ Email: "a@b.co" });
      expect(parseAddress('"Mohr, Inmuebles" <a@b.co>')).toEqual({
        Email: "a@b.co",
        Name: "Mohr, Inmuebles",
      });
      expect(parseAddress("Mohr <a@b.co>")).toEqual({ Email: "a@b.co", Name: "Mohr" });
      expect(parseAddress("<a@b.co>")).toEqual({ Email: "a@b.co" });
    });

    it("without a relay configured nothing is forwarded (default)", async () => {
      const res = await request(app).post("/resend/emails").set(AUTH).send(body);
      expect(res.status).toBe(200);
    });
  });

  it("validates emails and requires auth", async () => {
    expect(
      (await request(app).post("/resend/emails").set(AUTH).send({ subject: "s" })).status,
    ).toBe(422);
    expect((await request(app).post("/resend/emails").send({})).status).toBe(401);
  });

  it("registers and verifies domains", async () => {
    const created = await request(app)
      .post("/resend/domains")
      .set(AUTH)
      .send({ name: "alfa.example.com" });
    expect(created.status).toBe(201);
    expect(created.body.records.length).toBeGreaterThan(0);
    expect(
      (await request(app).post("/resend/domains").set(AUTH).send({ name: "alfa.example.com" }))
        .status,
    ).toBe(409);
    expect((await request(app).post("/resend/domains").set(AUTH).send({})).status).toBe(422);
    await request(app).post(`/resend/domains/${created.body.id}/verify`).set(AUTH);
    expect(
      (await request(app).get(`/resend/domains/${created.body.id}`).set(AUTH)).body.status,
    ).toBe("pending");
    await request(app)
      .post(`/__control/resend/domains/${created.body.id}/status`)
      .send({ status: "verified" });
    expect(
      (await request(app).get(`/resend/domains/${created.body.id}`).set(AUTH)).body.status,
    ).toBe("verified");
    expect((await request(app).get("/resend/domains/x").set(AUTH)).status).toBe(404);
    expect((await request(app).post("/resend/domains/x/verify").set(AUTH)).status).toBe(404);
    expect(
      (await request(app).post("/__control/resend/domains/x/status").send({ status: "bogus" }))
        .status,
    ).toBe(400);
  });
});

describe("georef", () => {
  it("lists provinces and filters accent-insensitively", async () => {
    const all = await request(app).get("/georef/api/provincias");
    expect(all.body.cantidad).toBeGreaterThanOrEqual(4);
    const f = await request(app).get("/georef/api/provincias").query({ nombre: "cordoba" });
    expect(f.body.provincias.map((p: { nombre: string }) => p.nombre)).toEqual(["Córdoba"]);
  });

  it("finds Crespo in Entre Rios by province id or name", async () => {
    const byId = await request(app)
      .get("/georef/api/localidades")
      .query({ provincia: "30", nombre: "crespo" });
    expect(byId.body.localidades[0]).toMatchObject({
      nombre: "Crespo",
      provincia: { nombre: "Entre Ríos" },
      departamento: { id: "30084", nombre: "Paraná" },
    });
    const byName = await request(app)
      .get("/georef/api/localidades")
      .query({ provincia: "entre rios" });
    expect(byName.body.cantidad).toBe(6);
    const max = await request(app).get("/georef/api/localidades").query({ max: 1 });
    expect(max.body.cantidad).toBe(1);
    expect(max.body.total).toBe(19);
  });

  it("includes Misiones with its official id", async () => {
    const res = await request(app).get("/georef/api/provincias").query({ nombre: "misiones" });
    expect(res.body.provincias[0]).toMatchObject({ id: "54", nombre: "Misiones" });
  });

  it("lists departments by province with the real response shape", async () => {
    const res = await request(app).get("/georef/api/departamentos").query({ provincia: "30" });
    expect(res.body).toMatchObject({ cantidad: 4, total: 4, inicio: 0 });
    expect(res.body.departamentos[0]).toMatchObject({
      id: "30008",
      nombre: "Colón",
      provincia: { id: "30" },
    });
  });

  it("paginates with inicio and max and reports the total", async () => {
    const first = await request(app)
      .get("/georef/api/localidades")
      .query({ provincia: "30", max: 4, inicio: 0 });
    const second = await request(app)
      .get("/georef/api/localidades")
      .query({ provincia: "30", max: 4, inicio: 4 });
    expect(first.body).toMatchObject({ cantidad: 4, inicio: 0, total: 6 });
    expect(second.body).toMatchObject({ cantidad: 2, inicio: 4, total: 6 });
  });

  it("projects `campos` including nested fields", async () => {
    const res = await request(app)
      .get("/georef/api/localidades")
      .query({ provincia: "30", campos: "id,nombre,departamento.id", max: 1 });
    expect(res.body.localidades[0]).toEqual({
      id: "30008020",
      nombre: "Colón",
      departamento: { id: "30008" },
    });
    expect(res.body.parametros.campos).toEqual(["id", "nombre", "departamento.id"]);
  });

  it("rejects max above 5000 with the real error shape", async () => {
    const res = await request(app).get("/georef/api/localidades").query({ max: 5001 });
    expect(res.status).toBe(400);
    expect(res.body.errores[0]).toMatchObject({ codigo_interno: 1001, nombre_parametro: "max" });
  });
});

describe("ibge", () => {
  it("lists the launch states with ids and acronyms", async () => {
    const res = await request(app).get("/ibge/api/v1/localidades/estados");
    expect(res.body.map((e: { sigla: string }) => e.sigla)).toEqual(["PR", "SC", "RS"]);
    expect(res.body[1]).toMatchObject({ id: 42, nome: "Santa Catarina", regiao: { sigla: "S" } });
  });

  it("lists microregions of a state with the nested mesoregion and UF", async () => {
    const res = await request(app).get("/ibge/api/v1/localidades/estados/42/microrregioes");
    expect(res.body[0]).toMatchObject({
      id: 42001,
      nome: "São Miguel do Oeste",
      mesorregiao: { UF: { id: 42, sigla: "SC" } },
    });
  });

  it("lists municipalities of a state and of a microregion", async () => {
    const byState = await request(app).get("/ibge/api/v1/localidades/estados/SC/municipios");
    expect(byState.body.map((m: { nome: string }) => m.nome)).toEqual([
      "Blumenau",
      "Florianópolis",
      "São Miguel do Oeste",
    ]);
    expect(byState.body[0].microrregiao).toMatchObject({ id: 42016 });
    const byMicro = await request(app).get(
      "/ibge/api/v1/localidades/microrregioes/42001/municipios",
    );
    expect(byMicro.body).toHaveLength(1);
  });

  it("returns a null microregion for the municipality that has none", async () => {
    const res = await request(app).get("/ibge/api/v1/localidades/estados/43/municipios");
    expect(res.body.some((m: { microrregiao: unknown }) => m.microrregiao === null)).toBe(true);
  });

  it("answers [] for an unknown state, like the real API", async () => {
    const res = await request(app).get("/ibge/api/v1/localidades/estados/99/municipios");
    expect(res.body).toEqual([]);
  });

  it("supports injected faults on the ibge service", async () => {
    await request(app).post("/__control/faults").send({ service: "ibge", status: 503, times: 1 });
    expect((await request(app).get("/ibge/api/v1/localidades/estados")).status).toBe(503);
    expect((await request(app).get("/ibge/api/v1/localidades/estados")).status).toBe(200);
  });
});

describe("control: faults, latency, reset", () => {
  it("injects a fault N times then recovers, scoped by service", async () => {
    await request(app).post("/__control/faults").send({ service: "georef", status: 503, times: 2 });
    expect((await request(app).get("/georef/api/provincias")).status).toBe(503);
    expect((await request(app).get("/resend/domains/x").set(AUTH)).status).toBe(404);
    expect((await request(app).get("/georef/api/provincias")).status).toBe(503);
    expect((await request(app).get("/georef/api/provincias")).status).toBe(200);
  });

  it("supports pathContains and persistent faults cleared by DELETE", async () => {
    await request(app)
      .post("/__control/faults")
      .send({ service: "vercel", status: 500, pathContains: "deployments" });
    expect(
      (await request(app).post("/vercel/v10/projects").set(AUTH).send({ name: "p" })).status,
    ).toBe(200);
    expect((await request(app).post("/vercel/v13/deployments").set(AUTH).send({})).status).toBe(
      500,
    );
    expect((await request(app).post("/vercel/v13/deployments").set(AUTH).send({})).status).toBe(
      500,
    );
    await request(app).delete("/__control/faults");
    expect((await request(app).post("/vercel/v13/deployments").set(AUTH).send({})).status).toBe(
      404,
    );
  });

  it("returns a custom fault body and validates the fault input", async () => {
    await request(app)
      .post("/__control/faults")
      .send({ service: "resend", status: 429, times: 1, body: { name: "rate_limit" } });
    const res = await request(app).post("/resend/emails").set(AUTH).send({});
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ name: "rate_limit" });
    expect(
      (await request(app).post("/__control/faults").send({ service: "nope", status: 500 })).status,
    ).toBe(400);
    expect(
      (await request(app).post("/__control/faults").send({ service: "resend", status: 200 }))
        .status,
    ).toBe(400);
  });

  it("adds latency and validates input", async () => {
    await request(app).post("/__control/latency").send({ service: "georef", ms: 60 });
    const t0 = Date.now();
    await request(app).get("/georef/api/provincias");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
    await request(app).post("/__control/latency").send({ service: "georef", ms: 0 });
    expect(state.latencyMs.georef).toBeUndefined();
    expect(
      (await request(app).post("/__control/latency").send({ service: "georef", ms: -1 })).status,
    ).toBe(400);
  });

  it("logs requests and reset clears every store and the id counters", async () => {
    await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .send({ from: "a@b.c", to: "x@example.com", subject: "s" });
    await request(app).post("/__control/faults").send({ service: "georef", status: 500 });
    const log = await request(app).get("/__inspect/requests");
    expect(log.body.requests).toContainEqual({
      service: "resend",
      method: "POST",
      path: "/resend/emails",
      status: 200,
    });
    expect((await request(app).get("/__control/state")).body.counts.emails).toBe(1);

    expect((await request(app).post("/__control/reset")).body).toEqual({ ok: true });
    const after = await request(app).get("/__control/state");
    expect(after.body.counts.emails).toBe(0);
    expect(after.body.faults).toEqual([]);
    const again = await request(app)
      .post("/resend/emails")
      .set(AUTH)
      .send({ from: "a@b.c", to: "x@example.com", subject: "s" });
    expect(again.body.id).toBe("email_1");
  });
});

describe("onboard support (M9-03)", () => {
  it("vercel: el proyecto guarda su configuracion, PATCH la converge y la contrasena nunca se guarda", async () => {
    const created = await request(app)
      .post("/vercel/v10/projects")
      .set(AUTH)
      .send({ name: "beta-site", rootDirectory: "apps/site", productionBranch: "release" });
    const id = created.body.id as string;
    const patched = await request(app)
      .patch(`/vercel/v9/projects/${id}`)
      .set(AUTH)
      .send({
        productionBranch: "main",
        commandForIgnoringBuildStep: "npx turbo-ignore @smartprop/site",
        passwordProtection: { deploymentType: "preview", password: "not-stored-anywhere" },
      });
    expect(patched.status).toBe(200);
    const inspected = await request(app).get("/__inspect/vercel");
    const project = inspected.body.projects[0];
    expect(project.settings).toEqual({
      rootDirectory: "apps/site",
      productionBranch: "main",
      commandForIgnoringBuildStep: "npx turbo-ignore @smartprop/site",
    });
    expect(project.previewPasswordProtected).toBe(true);
    expect(JSON.stringify(inspected.body)).not.toContain("not-stored-anywhere");
    expect((await request(app).patch("/vercel/v9/projects/nope").set(AUTH).send({})).status).toBe(
      404,
    );
  });

  it("resend: GET /domains lista los dominios registrados", async () => {
    expect((await request(app).get("/resend/domains").set(AUTH)).body).toEqual({ data: [] });
    await request(app).post("/resend/domains").set(AUTH).send({ name: "inmo.com.ar" });
    const list = await request(app).get("/resend/domains").set(AUTH);
    expect(list.body.data).toEqual([{ id: "dom_1", name: "inmo.com.ar", status: "not_started" }]);
  });
});
