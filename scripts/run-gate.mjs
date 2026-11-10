#!/usr/bin/env node
// Ejecuta una compuerta de pruebas (integration, contract, isolation, e2e, load) via Turborepo.
//
// Cada workspace expone un script `test:<gate>` cuando tiene pruebas de ese tipo. Mientras
// ninguno lo defina, la compuerta es un placeholder y pasa con un aviso (TODO por hito).
// Con REQUIRE_TESTS=1 una compuerta sin suites FALLA (se activa por hito, ver ci.yml).
//
// Uso: node scripts/run-gate.mjs <integration|contract|isolation|e2e|load>
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GATES = ["integration", "contract", "isolation", "e2e", "load"];
const gate = process.argv[2];
if (!GATES.includes(gate)) {
  console.error(`Uso: run-gate.mjs <${GATES.join("|")}>`);
  process.exit(2);
}

const root = join(fileURLToPath(import.meta.url), "..", "..");
const script = `test:${gate}`;

function workspaceDirs() {
  const dirs = [];
  for (const group of ["apps", "packages", "tests"]) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(base, entry.name, "package.json"))) {
        dirs.push(join(base, entry.name));
      }
    }
  }
  return dirs;
}

const owners = workspaceDirs().filter((dir) => {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  return Boolean(pkg.scripts?.[script]);
});

if (owners.length === 0) {
  if (process.env.REQUIRE_TESTS === "1") {
    console.error(`[gate:${gate}] ningun workspace define "${script}" y REQUIRE_TESTS=1: falla.`);
    process.exit(1);
  }
  console.warn(
    `[gate:${gate}] placeholder: ningun workspace define "${script}" todavia (TODO por hito); pasa vacia.`,
  );
  process.exit(0);
}

const result = spawnSync("pnpm", ["exec", "turbo", "run", script], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
