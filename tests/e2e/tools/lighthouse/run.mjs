// Corre Lighthouse (mobile) contra un Chrome ya abierto con depuracion remota y escribe el informe JSON por stdout.
// Uso: node run.mjs <url> <puerto>
import lighthouse from "lighthouse";

const [url, port] = process.argv.slice(2);
if (!url || !port) throw new Error("Uso: node run.mjs <url> <puerto>");
const result = await lighthouse(url, {
  port: Number(port),
  output: "json",
  logLevel: "error",
  formFactor: "mobile",
  onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
});
if (!result) throw new Error("Lighthouse no devolvio resultado");
process.stdout.write(JSON.stringify(result.lhr));
process.exit(0);
