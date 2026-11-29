#!/usr/bin/env node
// Chequeo de `test.fail` y pruebas saltadas (D21.5, estrategia-pruebas.md seccion 8).
//
// Reglas:
//   1. `test.skip`, `it.skip`, `describe.skip`, `test.fixme`, `it.fixme`, `xit`, `xtest`, `xdescribe`:
//      fallan siempre (no se saltea una prueba para que pase).
//   2. Cada `test.fail` / `it.fail` / `it.fails` / `test.fails` lleva en la misma linea o en la anterior un comentario
//      `// BUG-<ID> <AAAA-MM-DD>` (ID alfanumerico, fecha valida). Sin eso falla.
//   3. `test.fail` esta prohibido en `apps/api/test/isolation/**` y en archivos o casos SEC-01..SEC-15
//      (nombre del archivo, del test o de un describe que lo contiene).
//   4. Con `--release` (o RELEASE=1) cualquier `test.fail` falla: ningun hito se cierra con uno.
//   5. Cruce con la matriz: un BUG-<ID> que no figura en una fila con el semaforo rojo de
//      docs/desarrollo/matriz-trazabilidad.md genera un aviso (no falla).
//
// Uso: node scripts/check-test-fail.mjs [--release] [--root <dir>] [--matrix <archivo>]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".next",
  "dist",
  ".git",
  ".turbo",
  "coverage",
  "playwright-report",
  "test-results",
]);
const EXCLUDED_PATHS = [".claude/worktrees"];
const SPEC_FILE = /\.(test|spec)\.(ts|tsx)$/; // incluye .iso.test y .int.test
const TESTS_DIR_FILE = /\.(ts|tsx|js|mjs|cjs)$/;

// `test.fail` (Playwright) e `it.fails` / `test.fails` (Vitest).
const FAIL_CALL = /\b(?:test|it)\.fails?\b/;
const SKIP_CALL =
  /\b(?:(?:test|it)\.(?:skip|fixme)|(?:test\.)?describe\.(?:skip|fixme)|describe\.skip|xit|xtest|xdescribe)\b/;
const BUG_COMMENT =
  /\/\/\s*BUG-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\s+(\d{4})-(\d{2})-(\d{2})(?![\w-])/;
const BUG_ID_ANY = /BUG-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/;
const SEC_BLOCKING = /\bSEC-(?:0[1-9]|1[0-5])\b/i;
const TITLE = /\b(?:test|it|describe)(?:\.\w+)*\s*\(\s*(['"`])(.*?)\1/;
const TITLE_FALLBACK = /(['"`])(.*?)\1/;

const toPosix = (p) => p.split(sep).join("/");

function isValidDate(y, m, d) {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return (
    date.getUTCFullYear() === Number(y) &&
    date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d)
  );
}

function isCommentLine(line) {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

function indentOf(line) {
  return line.length - line.trimStart().length;
}

/** Titulos del caso y de los describe que lo contienen (por indentacion). */
function contextTitles(lines, index) {
  const titles = [];
  const own = TITLE.exec(lines[index]) ?? TITLE_FALLBACK.exec(lines[index]);
  if (own) titles.push(own[2]);
  else {
    // titulo en las lineas siguientes (llamada partida en varias lineas)
    for (let j = index + 1; j < Math.min(lines.length, index + 3); j++) {
      const m = TITLE_FALLBACK.exec(lines[j]);
      if (m) {
        titles.push(m[2]);
        break;
      }
    }
  }
  let indent = indentOf(lines[index]);
  for (let i = index - 1; i >= 0 && indent > 0; i--) {
    if (!lines[i].trim() || isCommentLine(lines[i])) continue;
    const ind = indentOf(lines[i]);
    if (ind < indent) {
      const m = TITLE.exec(lines[i]);
      if (m) titles.push(m[2]);
      indent = ind;
    }
  }
  return titles;
}

/**
 * Analiza un archivo. `relPath` en formato POSIX relativo a la raiz.
 * Devuelve { errors: string[], failMarks: { line, bugId|null }[] }.
 */
export function analyzeSource(relPath, text, { release = false } = {}) {
  const errors = [];
  const failMarks = [];
  const lines = text.split(/\r?\n/);
  const inIsolation =
    relPath.startsWith("apps/api/test/isolation/") || relPath.includes("/isolation/");
  const fileHasSec = SEC_BLOCKING.test(relPath.split("/").pop() ?? "");

  lines.forEach((line, i) => {
    if (isCommentLine(line)) return;
    const where = `${relPath}:${i + 1}`;

    if (SKIP_CALL.test(line)) {
      errors.push(`${where}: prueba saltada (skip/fixme): prohibido, se arregla o se reporta.`);
    }
    if (!FAIL_CALL.test(line)) return;

    const sameLine = BUG_COMMENT.exec(line);
    const prevLine = i > 0 ? BUG_COMMENT.exec(lines[i - 1]) : null;
    const match = sameLine ?? (prevLine && lines[i - 1].trim().startsWith("//") ? prevLine : null);
    const anyId = BUG_ID_ANY.exec(line) ?? (i > 0 ? BUG_ID_ANY.exec(lines[i - 1]) : null);
    failMarks.push({ line: i + 1, bugId: match ? match[1] : (anyId?.[1] ?? null) });

    if (!match) {
      errors.push(
        `${where}: test.fail sin comentario "// BUG-<ID> <AAAA-MM-DD>" en la misma linea o la anterior.`,
      );
    } else if (!isValidDate(match[2], match[3], match[4])) {
      errors.push(
        `${where}: fecha invalida en el comentario de BUG-${match[1]} (${match[2]}-${match[3]}-${match[4]}).`,
      );
    }

    if (inIsolation) {
      errors.push(`${where}: test.fail prohibido en la suite de aislamiento.`);
    } else if (fileHasSec || contextTitles(lines, i).some((t) => SEC_BLOCKING.test(t))) {
      errors.push(`${where}: test.fail prohibido en un caso SEC bloqueante.`);
    }
    if (release) {
      errors.push(`${where}: test.fail presente con --release: ningun hito se cierra con uno.`);
    }
  });

  return { errors, failMarks };
}

function* walk(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = toPosix(relative(root, full));
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      if (EXCLUDED_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
      yield* walk(root, full);
    } else if (entry.isFile()) {
      yield { full, rel };
    }
  }
}

function isTestFile(rel) {
  if (SPEC_FILE.test(rel)) return true;
  return rel.startsWith("tests/") && TESTS_DIR_FILE.test(rel);
}

/** IDs de bug con semaforo rojo en la matriz. null si no hay matriz. */
export function redBugIds(matrixPath) {
  if (!existsSync(matrixPath)) return null;
  const ids = new Set();
  for (const line of readFileSync(matrixPath, "utf8").split(/\r?\n/)) {
    if (!line.includes("\u{1F7E5}")) continue;
    for (const m of line.matchAll(/BUG-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/g)) ids.add(m[1]);
  }
  return ids;
}

export function run({ root, release = false, matrixPath } = {}) {
  const errors = [];
  const warnings = [];
  const marks = [];
  let scanned = 0;
  for (const { full, rel } of walk(root)) {
    if (!isTestFile(rel)) continue;
    scanned += 1;
    const result = analyzeSource(rel, readFileSync(full, "utf8"), { release });
    errors.push(...result.errors);
    for (const mark of result.failMarks) marks.push({ file: rel, ...mark });
  }

  if (marks.length > 0) {
    const red = redBugIds(matrixPath ?? join(root, "docs/desarrollo/matriz-trazabilidad.md"));
    if (red === null) {
      warnings.push(
        "no se encontro docs/desarrollo/matriz-trazabilidad.md: no se cruzaron los BUG-<ID>.",
      );
    } else {
      for (const m of marks) {
        if (m.bugId && !red.has(m.bugId)) {
          warnings.push(
            `${m.file}:${m.line}: BUG-${m.bugId} no figura con el semaforo rojo en la matriz de trazabilidad.`,
          );
        }
      }
    }
  }
  return { errors, warnings, scanned, failCount: marks.length };
}

function main(argv) {
  const args = argv.slice(2);
  const release = args.includes("--release") || process.env.RELEASE === "1";
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const defaultRoot = resolve(fileURLToPath(import.meta.url), "..", "..");
  const root = resolve(opt("--root") ?? defaultRoot);
  const matrix = opt("--matrix");
  const { errors, warnings, scanned, failCount } = run({
    root,
    release,
    matrixPath: matrix ? resolve(matrix) : undefined,
  });
  for (const w of warnings) console.warn(`[check-test-fail] aviso: ${w}`);
  for (const e of errors) console.error(`[check-test-fail] ERROR ${e}`);
  if (errors.length > 0) {
    console.error(
      `[check-test-fail] fallo: ${errors.length} problema(s) en ${scanned} archivo(s) de pruebas.`,
    );
    return 1;
  }
  console.log(
    `[check-test-fail] ok: ${scanned} archivo(s) de pruebas, ${failCount} test.fail${release ? " (modo --release)" : ""}.`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv));
}
