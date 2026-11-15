import { createApp } from "./app.js";

const port = Number(process.env["PORT"] ?? 4010);
// MAILPIT_URL (p. ej. http://mailpit:8025): el fake de Resend reenvia cada email a Mailpit. Es una variable del
// entorno del servidor, NUNCA un dato del pedido (no hay SSRF desde la API del fake).
const mailpitUrl = process.env["MAILPIT_URL"];
const app = createApp(undefined, mailpitUrl ? { mailpit: { url: mailpitUrl } } : {});

const server = app.listen(port, "0.0.0.0", () => {
  console.warn(`[fakes] escuchando en :${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
