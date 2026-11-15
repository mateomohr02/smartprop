import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const root = import.meta.dirname;
const adminSources = [
  ...sourceFiles(root),
  ...sourceFiles(join(root, "..", "..", "app", "(admin)")),
];

/**
 * SEC-15 / D20: el superadmin nunca ve contactos, leads, visitas ni usuarios. El backoffice no tiene cómo pedirlos
 * (ninguna ruta de la API del backoffice los devuelve) y esta prueba falla si alguien agrega la llamada o el campo.
 */
describe("el backoffice no pide ni muestra datos de personas", () => {
  it("hay código del backoffice que revisar", () => {
    expect(adminSources.length).toBeGreaterThan(30);
  });

  it("ninguna llamada a la API apunta a contactos, leads, visitas, usuarios ni invitaciones", () => {
    const forbidden = /["'`]\/(?:leads|contacts|visits|users|invitations|consents|activities)\b/;
    const offenders = adminSources.filter((file) => forbidden.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("los endpoints que usa son solo /admin/*", () => {
    const calls = adminSources.flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(/(?:authedRequest|callAction)\(\s*[`"']([^`"']+)/g),
      ].map((m) => m[1] ?? ""),
    );
    expect(calls.length).toBeGreaterThan(15);
    expect(calls.filter((url) => !url.startsWith("/admin/"))).toEqual([]);
  });

  it("no usa los DTOs ni los schemas de personas de packages/shared", () => {
    const personal = /\b(?:Lead|Contact|Visit|UserLookup|Invitation|Consent)\w*(?:Dto|Schema)\b/;
    const offenders = adminSources.filter((file) => personal.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("el alta de inmobiliaria no tiene campos del titular", () => {
    const create = readFileSync(join(root, "components", "new-tenant-dialog.tsx"), "utf8");
    expect(create).not.toMatch(/ownerEmail|ownerName|register\("owner/i);
  });
});
