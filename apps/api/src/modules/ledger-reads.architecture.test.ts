import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Prueba de arquitectura (N3, 2.ª verificacion de seguridad de GM2). Fuera de `ledger` (y de `reports`, que lee saldos para
 * informes), ningun modulo puede llamar a `balances` ni a `lockCurrency` del servicio del libro: quien chequea fondos de terceros
 * antes de postear usa `readThirdPartyFunds`, que toma el bloqueo por moneda y despues lee. Detecta por AST el acceso a la
 * propiedad (`x.balances`, `x["balances"]`) y su desestructuracion (`const { balances } = ledger`).
 */
const FORBIDDEN = new Set(["balances", "lockCurrency"]);
const ALLOWED_MODULES = new Set(["ledger", "reports"]);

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

  it("ningun modulo fuera de `ledger` y `reports` llama a `balances` ni a `lockCurrency`", () => {
    const here = fileURLToPath(import.meta.url);
    const modulesDir = dirname(here);
    const offenders: string[] = [];
    for (const file of tsFiles(modulesDir)) {
      const [moduleName] = relative(modulesDir, file).split(sep);
      if (!moduleName || ALLOWED_MODULES.has(moduleName)) continue;
      // Este mismo archivo cuelga de `modules/` y nombra los metodos prohibidos como datos.
      if (file === here) continue;
      const hits = findForbiddenLedgerReads(readFileSync(file, "utf8"));
      if (hits.length > 0) offenders.push(`${relative(modulesDir, file)}: ${hits.join(", ")}`);
    }
    expect(offenders).toEqual([]);
  });
});
