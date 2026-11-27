/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

describe("consumo en Node puro", () => {
  it("tras compilar, node resuelve @smartprop/shared y todos sus subpaths", () => {
    const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
    execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: packageRoot });
    const output = execFileSync(process.execPath, ["scripts/smoke-node.mjs"], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    expect(output).toContain("ok @smartprop/shared\n");
    for (const sub of [
      "enums",
      "common",
      "http",
      "tenants",
      "users",
      "auth",
      "catalog",
      "inventory",
      "site",
      "leads",
      "metrics",
      "admin",
      "management",
    ]) {
      expect(output).toContain(`ok @smartprop/shared/${sub}\n`);
    }
    expect(output).toContain("ok validacion con Zod en runtime");
  }, 60_000);
});
