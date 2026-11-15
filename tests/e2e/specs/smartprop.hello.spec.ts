import { expect, test } from "../fixtures";

test("M0 · smartprop · /smartprop responde 200 (sitio comercial)", async ({
  request,
  smartpropUrl,
}) => {
  const res = await request.get(smartpropUrl);
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain("SmartProp");
  // Fuera de produccion (el E2E no define VERCEL_ENV) todo smartprop lleva noindex (M1-D2).
  // El caso de produccion (comercial indexable) lo cubren las pruebas unitarias de apps/smartprop.
  expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
});

test("M0 · smartprop · /smartprop/panel responde 200 con noindex", async ({
  request,
  smartpropUrl,
}) => {
  const res = await request.get(`${smartpropUrl}/panel`);
  expect(res.status()).toBe(200);
  expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
});

test("M0 · smartprop · /smartprop/admin tambien lleva noindex", async ({
  request,
  smartpropUrl,
}) => {
  const res = await request.get(`${smartpropUrl}/admin`);
  expect(res.status()).toBe(200);
  expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
});

test("M0 · smartprop · la pagina comercial carga en el navegador", async ({
  page,
  smartpropUrl,
}) => {
  await page.goto(smartpropUrl);
  // M10-01: la home ya no es un esqueleto; su unico h1 nombra a SmartProp.
  await expect(page.getByRole("heading", { level: 1, name: /SmartProp/ })).toBeVisible();
});
