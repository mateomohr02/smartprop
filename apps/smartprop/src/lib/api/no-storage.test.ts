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

describe("codigo de la app", () => {
  const files = sourceFiles(join(import.meta.dirname, "..", ".."));

  it("no referencia localStorage ni sessionStorage", () => {
    const offenders = files.filter((f) =>
      /\b(localStorage|sessionStorage)\b/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("solo el cliente de API llama fetch directo", () => {
    const offenders = files.filter(
      (f) => !f.includes(join("lib", "api")) && /\bfetch\s*\(/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
