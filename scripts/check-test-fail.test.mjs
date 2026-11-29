// Pruebas de scripts/check-test-fail.mjs. Ejecutar: node --test scripts/check-test-fail.test.mjs
// Usan archivos temporales fuera del repo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { analyzeSource, run } from "./check-test-fail.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "check-test-fail.mjs");
const tmpRoots = [];

function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), "check-test-fail-"));
  tmpRoots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

after(() => {
  for (const r of tmpRoots) rmSync(r, { recursive: true, force: true });
});

const RED = "\u{1F7E5}";

describe("analyzeSource", () => {
  it("acepta test.fail con el comentario en la linea anterior", () => {
    const src = `// BUG-QA-7 2026-11-12\ntest.fail("x", async () => {});\n`;
    assert.deepEqual(analyzeSource("tests/e2e/a.spec.ts", src).errors, []);
  });

  it("acepta test.fail con el comentario en la misma linea", () => {
    const src = `it.fail("x", () => {}); // BUG-123 2026-02-28\n`;
    assert.deepEqual(analyzeSource("apps/api/src/a.test.ts", src).errors, []);
  });

  it("detecta it.fails y test.fails de Vitest: con marca BUG se cuentan y sin marca fallan", () => {
    const ok = analyzeSource(
      "apps/api/test/a.test.ts",
      `// BUG-GM5-1 2026-11-28\nit.fails("x", () => {});\n`,
    );
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.failMarks.length, 1);
    const bare = analyzeSource(
      "a.test.ts",
      `it.fails("x", () => {});\ntest.fails("y", () => {});\n`,
    );
    assert.equal(bare.failMarks.length, 2);
    assert.equal(bare.errors.length, 2);
    assert.match(bare.errors[0], /sin comentario/);
    const release = analyzeSource("a.test.ts", `// BUG-1 2026-11-12\nit.fails("x", () => {});\n`, {
      release: true,
    });
    assert.match(release.errors[0], /--release/);
  });

  it("rechaza test.fail sin comentario", () => {
    const { errors } = analyzeSource("a.test.ts", `test.fail("x", () => {});\n`);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /sin comentario/);
  });

  it("rechaza comentario sin fecha o con fecha invalida", () => {
    assert.equal(
      analyzeSource("a.test.ts", `// BUG-1\ntest.fail("x", () => {});\n`).errors.length,
      1,
    );
    const bad = analyzeSource("a.test.ts", `// BUG-1 2026-02-30\ntest.fail("x", () => {});\n`);
    assert.match(bad.errors[0], /fecha invalida/);
    const bad2 = analyzeSource("a.test.ts", `// BUG-1 2026-13-01\ntest.fail("x", () => {});\n`);
    assert.match(bad2.errors[0], /fecha invalida/);
  });

  it("rechaza el comentario separado por una linea en blanco", () => {
    const src = `// BUG-1 2026-11-12\n\ntest.fail("x", () => {});\n`;
    assert.equal(analyzeSource("a.test.ts", src).errors.length, 1);
  });

  it("prohibe test.fail en la suite de aislamiento", () => {
    const src = `// BUG-1 2026-11-12\nit.fail("x", () => {});\n`;
    const { errors } = analyzeSource("apps/api/test/isolation/jobs.iso.test.ts", src);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /aislamiento/);
  });

  it("prohibe test.fail en casos SEC (nombre del test, describe o archivo)", () => {
    const byTitle = `// BUG-1 2026-11-12\ntest.fail("SEC-10 pierde datos", () => {});\n`;
    assert.match(analyzeSource("tests/e2e/a.spec.ts", byTitle).errors[0], /SEC bloqueante/);

    const byDescribe = [
      `describe("SEC-13 enumeracion", () => {`,
      `  // BUG-1 2026-11-12`,
      `  it.fail("devuelve 404", () => {});`,
      `});`,
      ``,
    ].join("\n");
    assert.match(analyzeSource("a.test.ts", byDescribe).errors[0], /SEC bloqueante/);

    const byFile = `// BUG-1 2026-11-12\ntest.fail("x", () => {});\n`;
    assert.match(
      analyzeSource("tests/e2e/specs/sec-02-cross.spec.ts", byFile).errors[0],
      /SEC bloqueante/,
    );
  });

  it("no confunde un describe hermano SEC con el caso", () => {
    const src = [
      `describe("SEC-10 a", () => {`,
      `  it("ok", () => {});`,
      `});`,
      `describe("login", () => {`,
      `  // BUG-9 2026-11-12`,
      `  it.fail("x", () => {});`,
      `});`,
      ``,
    ].join("\n");
    assert.deepEqual(analyzeSource("a.test.ts", src).errors, []);
  });

  it("falla siempre con skip y fixme", () => {
    for (const call of [
      `test.skip("x", () => {});`,
      `it.skip("x", () => {});`,
      `describe.skip("x", () => {});`,
      `test.describe.skip("x", () => {});`,
      `test.fixme("x", () => {});`,
      `it.fixme("x", () => {});`,
      `xit("x", () => {});`,
    ]) {
      const { errors } = analyzeSource("a.test.ts", `${call}\n`);
      assert.equal(errors.length, 1, call);
      assert.match(errors[0], /saltada/);
    }
  });

  it("ignora comentarios y no marca it.only ni test normales", () => {
    const src = `// test.fail("x") y it.skip documentados\n/* test.fixme */\n * it.skip\ntest("ok", () => {});\n`;
    assert.deepEqual(analyzeSource("a.test.ts", src).errors, []);
  });

  it("con release cualquier test.fail falla aunque este bien marcado", () => {
    const src = `// BUG-1 2026-11-12\ntest.fail("x", () => {});\n`;
    const { errors } = analyzeSource("a.test.ts", src, { release: true });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /--release/);
  });
});

describe("run (archivos temporales)", () => {
  it("repo limpio: 0 errores", () => {
    const root = makeRepo({
      "apps/api/src/a.test.ts": `test("ok", () => {});\n`,
      "tests/e2e/specs/x.spec.ts": `test("ok", async () => {});\n`,
    });
    const r = run({ root });
    assert.deepEqual(r.errors, []);
    assert.equal(r.scanned, 2);
  });

  it("excluye node_modules, .next, dist y .claude/worktrees", () => {
    const bad = `test.skip("x", () => {});\n`;
    const root = makeRepo({
      "node_modules/p/a.test.ts": bad,
      "apps/site/.next/b.test.ts": bad,
      "apps/api/dist/c.test.ts": bad,
      ".claude/worktrees/w/apps/d.test.ts": bad,
      "apps/api/src/ok.test.ts": `test("ok", () => {});\n`,
    });
    const r = run({ root });
    assert.deepEqual(r.errors, []);
    assert.equal(r.scanned, 1);
  });

  it("revisa tests/** aunque no sea .spec y los .iso.test / .int.test", () => {
    const bad = `test.skip("x", () => {});\n`;
    const root = makeRepo({
      "tests/e2e/fixtures.ts": bad,
      "apps/api/test/isolation/a.iso.test.ts": bad,
      "apps/api/test/integration/b.int.test.ts": bad,
      "apps/api/src/no-es-test.ts": bad,
    });
    assert.equal(run({ root }).errors.length, 3);
  });

  it("avisa (sin fallar) si el BUG no esta en rojo en la matriz", () => {
    const root = makeRepo({
      "docs/desarrollo/matriz-trazabilidad.md": `| E2E-04 | x | ${RED} BUG-QA-7 |\n| E2E-05 | y | ok BUG-QA-8 |\n`,
      "tests/e2e/specs/a.spec.ts": [
        `// BUG-QA-7 2026-11-12`,
        `test.fail("a", () => {});`,
        `// BUG-QA-8 2026-11-12`,
        `test.fail("b", () => {});`,
        ``,
      ].join("\n"),
    });
    const r = run({ root });
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /BUG-QA-8/);
  });

  it("avisa si no existe la matriz", () => {
    const root = makeRepo({
      "tests/e2e/a.spec.ts": `// BUG-1 2026-11-12\ntest.fail("a", () => {});\n`,
    });
    const r = run({ root });
    assert.deepEqual(r.errors, []);
    assert.match(r.warnings[0], /matriz/);
  });
});

describe("CLI", () => {
  const exec = (root, ...extra) =>
    spawnSync(process.execPath, [SCRIPT, "--root", root, ...extra], { encoding: "utf8" });

  it("exit 0 con un test.fail valido, 1 con --release", () => {
    const root = makeRepo({
      "docs/desarrollo/matriz-trazabilidad.md": `| x | ${RED} BUG-1 |\n`,
      "tests/e2e/a.spec.ts": `// BUG-1 2026-11-12\ntest.fail("a", () => {});\n`,
    });
    assert.equal(exec(root).status, 0);
    const release = exec(root, "--release");
    assert.equal(release.status, 1);
    assert.match(release.stderr, /--release/);
  });

  it("RELEASE=1 equivale a --release", () => {
    const root = makeRepo({
      "tests/e2e/a.spec.ts": `// BUG-1 2026-11-12\ntest.fail("a", () => {});\n`,
    });
    const r = spawnSync(process.execPath, [SCRIPT, "--root", root], {
      encoding: "utf8",
      env: { ...process.env, RELEASE: "1" },
    });
    assert.equal(r.status, 1);
  });

  it("exit 1 con un test.fail sin comentario", () => {
    const root = makeRepo({ "tests/e2e/a.spec.ts": `test.fail("a", () => {});\n` });
    assert.equal(exec(root).status, 1);
  });
});
