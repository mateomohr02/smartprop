import { createApp } from "./app.js";

const port = Number(process.env["PORT"] ?? 4010);
const app = createApp();

const server = app.listen(port, "0.0.0.0", () => {
  console.warn(`[fakes] escuchando en :${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
