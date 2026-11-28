import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Prueba de arquitectura (N3, 2.ª verificacion de seguridad de GM2). Fuera de `db/`, `modules/ledger` y `modules/reports` (que lee saldos para
 * informes), ningun archivo de `apps/api/src` puede llamar a `balances` ni a `lockCurrency` del servicio del libro: quien chequea fondos de terceros
 * antes de postear usa `readThirdPartyFunds`, que toma el bloqueo por moneda y despues lee. Detecta por AST el acceso a la
 * propiedad (`x.balances`, `x["balances"]`) y su desestructuracion (`const { balances } = ledger`).
 */
const FORBIDDEN = new Set(["balances", "lockCurrency"]);
/** Rutas (relativas a `src/`, con `/`) donde SI se leen saldos: la capa de datos y los modulos `ledger` y `reports`. */
const ALLOWED_PREFIXES = ["db/", "modules/ledger/", "modules/reports/"];
/** La vista de saldos solo la nombra la capa de datos y el libro. */
const BALANCE_VIEW_PREFIXES = ["db/", "modules/ledger/"];

function findForbiddenLedgerReads(source: string): string[] {
  const file = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && FORBIDDEN.has(node.name.text)) {
      found.push(node.name.text);
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      FORBIDDEN.has(node.argumentExpression.text)
    ) {
      found.push(node.argumentExpression.text);
    } else if (ts.isBindingElement(node)) {
      const key = node.propertyName ?? node.name;
      if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && FORBIDDEN.has(key.text)) {
        found.push(key.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Timeout holgado: la prueba parsea con el AST de TypeScript todo `src` y, bajo carga (otras suites en paralelo), supera los 5 s por defecto. */
const SCAN_TIMEOUT_MS = 60_000;
/** El contenido de cada archivo se lee una sola vez para todas las pruebas de este archivo. */
const contents = new Map<string, string>();
function read(file: string): string {
  let text = contents.get(file);
  if (text === undefined) {
    text = readFileSync(file, "utf8");
    contents.set(file, text);
  }
  return text;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? tsFiles(path) : path.endsWith(".ts") ? [path] : [];
  });
}

describe("lecturas de saldos del libro (N3)", () => {
  it("el detector encuentra llamadas, accesos por corchetes y desestructuraciones", () => {
    expect(findForbiddenLedgerReads("await ledger.balances(ctx, [id]);")).toEqual(["balances"]);
    expect(findForbiddenLedgerReads('await ledger["lockCurrency"](ctx, "ARS");')).toEqual([
      "lockCurrency",
    ]);
    expect(findForbiddenLedgerReads("const { balances: b } = ledger;")).toEqual(["balances"]);
    expect(findForbiddenLedgerReads("await ledger.readThirdPartyFunds(ctx, 'ARS', id);")).toEqual(
      [],
    );
  });

  const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const here = fileURLToPath(import.meta.url);
  const relOf = (file: string): string => relative(srcDir, file).split(sep).join("/");
  const sources = tsFiles(srcDir).filter((file) => file !== here);

  it(
    "nada fuera de `db/`, `modules/ledger` y `modules/reports` llama a `balances` ni a `lockCurrency`",
    () => {
      const offenders: string[] = [];
      for (const file of sources) {
        const rel = relOf(file);
        if (ALLOWED_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue;
        const hits = findForbiddenLedgerReads(read(file));
        if (hits.length > 0) offenders.push(`${rel}: ${hits.join(", ")}`);
      }
      expect(offenders).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "la vista `LedgerBalance` no aparece fuera de `db/` y `modules/ledger`",
    () => {
      const offenders = sources
        .filter((file) => !BALANCE_VIEW_PREFIXES.some((prefix) => relOf(file).startsWith(prefix)))
        .filter((file) => read(file).includes("LedgerBalance"))
        .map(relOf);
      expect(offenders).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it("el recorrido ve archivos de todo `src` (no solo de `modules`)", () => {
    const rels = sources.map(relOf);
    expect(rels.some((rel) => rel.startsWith("shared/"))).toBe(true);
    expect(rels.some((rel) => rel.startsWith("worker/"))).toBe(true);
    expect(rels.some((rel) => rel.startsWith("modules/leases/"))).toBe(true);
  });
});
