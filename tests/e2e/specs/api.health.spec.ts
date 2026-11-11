import { expect, test } from "../fixtures";

test("M0 · api · GET /health responde 200 con el formato estandar", async ({ request, apiUrl }) => {
  const res = await request.get(`${apiUrl}/health`);
  expect(res.status()).toBe(200);
  const body: unknown = await res.json();
  expect(body).toMatchObject({ status: "success", data: { status: "ok" } });
});

test("M0 · api · una ruta inexistente responde 404 en el formato estandar", async ({
  request,
  apiUrl,
}) => {
  const res = await request.get(`${apiUrl}/no-existe`);
  expect(res.status()).toBe(404);
  expect(await res.json()).toEqual({ status: "fail", message: "Recurso no encontrado" });
});
