import { createMpDemoServer } from "./mp-app.js";

/**
 * Proceso del "Mercado Pago de la demo" (lo arranca `pnpm demo`; la logica esta en `mp-app.ts`). Solo escucha en loopback.
 * Variables: `PORT`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` y `API_URL` (a donde manda los webhooks firmados).
 */
const PORT = Number(process.env["PORT"] ?? 0);
const { server } = createMpDemoServer({
  token: process.env["MP_ACCESS_TOKEN"] ?? "",
  webhookSecret: process.env["MP_WEBHOOK_SECRET"] ?? "",
  apiUrl: process.env["API_URL"] ?? "http://127.0.0.1:7100",
});

server.listen(PORT, "127.0.0.1", () => {
  console.warn(`[mp-demo] escuchando en 127.0.0.1:${String(PORT)}`);
});
