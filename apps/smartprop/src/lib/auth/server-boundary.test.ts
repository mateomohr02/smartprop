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

const root = join(import.meta.dirname, "..", "..");
const files = sourceFiles(root);
const text = (file: string) => readFileSync(file, "utf8");
const clientFiles = files.filter((f) => /^\s*["']use client["']/m.test(text(f)));

/** Imports que no son solo de tipos. */
function runtimeImports(source: string): string[] {
  return [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gms)].map(
    (m) => m[1] ?? "",
  );
}

describe("frontera servidor / navegador", () => {
  it("hay componentes de cliente que verificar", () => {
    expect(clientFiles.length).toBeGreaterThan(3);
  });

  it("ningun componente de cliente importa codigo de servidor ni env de servidor", () => {
    const offenders = clientFiles.flatMap((file) =>
      runtimeImports(text(file))
        .filter(
          (spec) =>
            spec.includes("lib/api/server") ||
            spec.includes("lib/auth/session") ||
            spec.includes("next/headers") ||
            spec.includes("node:") ||
            spec === "@/config/env",
        )
        .map((spec) => `${file} -> ${spec}`),
    );
    expect(offenders).toEqual([]);
  });

  it("todo modulo de servidor importa 'server-only'", () => {
    const serverModules = files.filter((f) => {
      const rel = f.slice(root.length + 1).replace(/\\/g, "/");
      return (
        rel.startsWith("lib/api/server/") ||
        ["lib/auth/session.ts", "lib/auth/redirect.ts", "proxy.ts"].includes(rel)
      );
    });
    expect(serverModules.length).toBeGreaterThan(6);
    const missing = serverModules.filter((f) => !/^import ["']server-only["'];/m.test(text(f)));
    expect(missing).toEqual([]);
  });

  it("SMARTPROP_SERVER_SECRET solo se lee en config/env.ts y nunca con prefijo NEXT_PUBLIC_", () => {
    const readers = files.filter((f) => text(f).includes("SMARTPROP_SERVER_SECRET"));
    expect(readers.map((f) => f.slice(root.length + 1).replace(/\\/g, "/")).sort()).toEqual([
      "config/env.ts",
      "lib/api/server/context.ts",
      "proxy.ts",
    ]);
    expect(files.filter((f) => /NEXT_PUBLIC_\w*SECRET/.test(text(f)))).toEqual([]);
    // Lee todos los fuentes de la app: con la suite completa en paralelo supera los 5 s por defecto.
  }, 30_000);

  it("los tokens no llegan al navegador: ningun componente de cliente nombra las cookies de sesion", () => {
    const offenders = clientFiles.filter((f) =>
      /sp_access|sp_refresh|sp_2fa|document\.cookie/.test(text(f)),
    );
    expect(offenders).toEqual([]);
  });
});
