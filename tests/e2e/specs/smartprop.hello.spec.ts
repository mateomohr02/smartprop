import { expect, test } from "../fixtures";

test("M0 · smartprop · /smartprop responde 200 (sitio comercial)", async ({
  request,
  smartpropUrl,
}) => {
  const res = await request.get(smartpropUrl);
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain("SmartProp");
  // El sitio comercial si se indexa: no lleva noindex.
  expect(res.headers()["x-robots-tag"] ?? "").not.toContain("noindex");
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
  await expect(page.getByRole("heading", { name: "SmartProp" })).toBeVisible();
});
