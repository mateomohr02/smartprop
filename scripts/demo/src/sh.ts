import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DemoError } from "./config.js";
import { logDir, type DemoProc } from "./state.js";

/** Corre un comando y espera; con `capture` devuelve la salida. Falla con el codigo de salida (sin imprimir variables de entorno). */
export function run(
  command: string,
  args: string[],
  options: { cwd: string; env?: Record<string, string>; label: string; quiet?: boolean },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: options.quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"],
      shell: process.platform === "win32" && command === "pnpm",
    });
    let out = "";
    child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (out += d.toString()));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new DemoError(
            `${options.label} fallo (exit ${String(code)})${out ? `:\n${out.slice(-1500)}` : ""}`,
          ),
        );
    });
  });
}

export function runNodeTs(
  file: string[],
  cwd: string,
  env: Record<string, string>,
  label: string,
): Promise<void> {
  return run(process.execPath, ["--import", "tsx", ...file], { cwd, env, label, quiet: true });
}

/** Arranca un proceso de larga vida SIN atarlo a esta terminal; la salida va a `.state/logs/<name>.log`. */
export function startDetached(
  name: string,
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: Record<string, string>;
    match: string;
    unset?: readonly string[];
    fingerprint?: string;
  },
): DemoProc {
  mkdirSync(logDir(), { recursive: true });
  const fd = openSync(join(logDir(), `${name}.log`), "a");
  // `unset`: variables que el hijo NO debe heredar del shell (p. ej. una URL de fakes que desviaria un servicio real).
  const env: Record<string, string | undefined> = { ...process.env, ...options.env };
  for (const key of options.unset ?? []) {
    if (!(key in options.env)) delete env[key];
  }
  const child = spawn(command, args, {
    cwd: options.cwd,
    env,
    stdio: ["ignore", fd, fd],
    detached: true,
    windowsHide: true,
  });
  child.unref();
  closeSync(fd);
  if (!child.pid) throw new DemoError(`No se pudo iniciar ${name}`);
  return {
    pid: child.pid,
    match: options.match,
    ...(options.fingerprint ? { fingerprint: options.fingerprint } : {}),
  };
}

function commandLine(pid: number): string | null {
  if (process.platform === "win32") {
    const r = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${String(pid)}").CommandLine`,
      ],
      { encoding: "utf8" },
    );
    const text = r.stdout.trim();
    return text === "" ? null : text;
  }
  const r = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  const text = r.stdout.trim();
  return text === "" ? null : text;
}

/** El pid sigue vivo Y es el proceso que arrancamos (su linea de comandos contiene `match`). */
export function isOurs(proc: DemoProc): boolean {
  const line = commandLine(proc.pid);
  return line !== null && line.includes(proc.match);
}

/** Detiene SOLO un proceso propio (verificado por su linea de comandos) y a sus hijos. Nunca toca otros node.exe. */
export function stopProc(proc: DemoProc): boolean {
  if (!isOurs(proc)) return false;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      process.kill(proc.pid, "SIGTERM");
    }
  }
  return true;
}

export async function waitFor(
  label: string,
  check: () => Promise<boolean>,
  timeoutMs = 120_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new DemoError(`${label} no respondio a tiempo (revise .state/logs)`);
}

export const httpOk =
  (url: string, accept: (status: number) => boolean = (s) => s >= 200 && s < 400) =>
  async (): Promise<boolean> =>
    accept((await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) })).status);
