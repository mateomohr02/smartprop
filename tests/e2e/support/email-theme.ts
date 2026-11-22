import { expect } from "@playwright/test";
import type { TestDb } from "./db";

/**
 * Tema de los emails de una inmobiliaria: el primario PUBLICADO de su sitio (`TenantSite.publishedConfig`), en el encabezado
 * (`bgcolor`) y en el boton. Los emails de las inmobiliarias llevan HTML (layout comun) ademas del texto plano.
 */
export async function publishedPrimary(db: TestDb, tenantId: string): Promise<string> {
  const row = await db.one<{ primary: string }>(
    `SELECT "publishedConfig"->'theme'->'colors'->>'primary' AS "primary" FROM "TenantSite" WHERE "tenantId" = $1`,
    [tenantId],
  );
  return row.primary.toUpperCase();
}

/** El HTML del email usa el color de la inmobiliaria en el encabezado, es de tablas con estilos en linea y no trae scripts. */
export function expectThemedHtml(
  html: string,
  primary: string,
  options: { button?: boolean } = {},
): void {
  expect(html, "el email trae parte HTML").not.toBe("");
  expect(html).toContain(`bgcolor="${primary}"`);
  expect(html).toContain("max-width:600px");
  expect(html).not.toMatch(/<script/i);
  if (options.button) {
    expect(html, "el boton lleva el color de la inmobiliaria").toContain(
      `<td align="center" bgcolor="${primary}"`,
    );
  }
}
