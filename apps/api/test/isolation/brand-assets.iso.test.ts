import { brandCloudinaryFolder, type SiteDraftDto } from "@smartprop/shared";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { startIsolationWorld } from "../../test-utils/isolation-world.js";

/**
 * Recursos de marca (D46.3) · aislamiento. La firma de logos y favicon es solo del superadmin y siempre cae en la carpeta
 * de marca del tenant de la RUTA; un `cloudinaryId` de la carpeta de OTRO tenant no se puede guardar en el borrador. La
 * cobertura generica de la ruta (SEC-01: token de tenant en `/admin` y B intacto) esta en `cases/admin-cases.ts`.
 */
const world = await startIsolationWorld();
const { app, seed } = world;
const sign = `/api/v1/admin/tenants/${seed.a.id}/site/brand/sign`;
const body = { kind: "logoLight", mimeType: "image/png", bytes: 1000 };

afterAll(async () => {
  await world.stop();
});

describe("marca · aislamiento entre inmobiliarias", () => {
  it("un usuario de inmobiliaria (cualquier rol) no firma: 403 con su token, 401 sin token; ni sobre su propio tenant", async () => {
    expect((await request(app).post(sign).send(body)).status).toBe(401);
    for (const role of ["owner", "admin", "agent"] as const) {
      for (const tenant of ["a", "b"] as const) {
        const res = await request(app)
          .post(`/api/v1/admin/tenants/${seed[tenant].id}/site/brand/sign`)
          .set("Authorization", `Bearer ${world.panelToken("a", role)}`)
          .send(body);
        expect(res.status, `${role} sobre ${tenant}`).toBe(403);
        expect(res.text).not.toContain("signature");
      }
    }
  });

  it("el superadmin recibe la firma de la carpeta del tenant de la ruta, nunca la de otro", async () => {
    const res = await request(app)
      .post(sign)
      .set("Authorization", `Bearer ${world.superadminToken()}`)
      .send({ ...body, folder: brandCloudinaryFolder(seed.b.id) });
    expect(res.status).toBe(422);
    const ok = await request(app)
      .post(sign)
      .set("Authorization", `Bearer ${world.superadminToken()}`)
      .send(body);
    expect(ok.status, ok.text).toBe(200);
    const data = (ok.body as { data: { folder: string } }).data;
    expect(data.folder).toBe(brandCloudinaryFolder(seed.a.id));
    expect(ok.text).not.toContain(seed.b.id);
  });

  it("un cloudinaryId de la marca de B no se guarda en el borrador de A (422) y el borrador no cambia", async () => {
    const auth = { Authorization: `Bearer ${world.superadminToken()}` };
    const draftUrl = `/api/v1/admin/tenants/${seed.a.id}/site/draft`;
    const current = (await request(app).get(draftUrl).set(auth)).body as { data: SiteDraftDto };
    const config = structuredClone(current.data.config);
    config.brand = {
      ...config.brand,
      logo: { light: { cloudinaryId: `${brandCloudinaryFolder(seed.b.id)}/logo` } },
    };
    const res = await request(app)
      .patch(draftUrl)
      .set(auth)
      .send({ config, expectedUpdatedAt: current.data.updatedAt });
    expect(res.status, res.text).toBe(422);
    const after = (await request(app).get(draftUrl).set(auth)).body as { data: SiteDraftDto };
    expect(after.data.config).toEqual(current.data.config);
    expect(after.data.updatedAt).toBe(current.data.updatedAt);
  });
});
