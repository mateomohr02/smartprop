import { readdirSync } from "node:fs";

type Pattern = string | RegExp | ReadonlyArray<string | RegExp> | undefined;

interface ProjectLike {
  name?: string | undefined;
  testMatch?: Pattern;
  testIgnore?: Pattern;
}

const SPEC_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

function matches(pattern: Pattern, file: string): boolean {
  if (pattern === undefined) return false;
  const list = Array.isArray(pattern) ? pattern : [pattern];
  return list.some((entry) =>
    typeof entry === "string" ? file.includes(entry) : new RegExp(entry).test(file),
  );
}

/** Proyectos de Playwright que correrian un archivo: `testMatch` (por defecto, todos) y no `testIgnore`. */
export function projectsRunning(projects: readonly ProjectLike[], file: string): string[] {
  return projects
    .filter((project) => project.testMatch === undefined || matches(project.testMatch, file))
    .filter((project) => !matches(project.testIgnore, file))
    .map((project) => project.name ?? "(sin nombre)");
}

export function listSpecFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => SPEC_FILE.test(name));
}

/**
 * Cada spec debe correr en UN solo proyecto. Los proyectos encadenados (`dependencies`) existen para que un spec que cambia
 * el estado global de A, B u Omega (features, plan, reloj del worker) corra solo: si ademas lo recoge `chromium`, corre en
 * paralelo con todo lo demas y rompe a quien supone ese estado (el blog «disponible en otro plan», `/pt` de un tenant sin
 * `i18n`) segun el momento. Devuelve un mensaje por cada spec que corre en cero o en mas de un proyecto.
 */
export function findPartitionErrors(
  projects: readonly ProjectLike[],
  specFiles: readonly string[],
): string[] {
  const errors: string[] = [];
  for (const file of specFiles) {
    const running = projectsRunning(projects, file);
    if (running.length !== 1) {
      errors.push(
        `${file}: corre en ${String(running.length)} proyectos (${running.join(", ") || "ninguno"}); debe correr en uno solo`,
      );
    }
  }
  return errors;
}
