#!/usr/bin/env node
// Escaneo de secretos. Misma compuerta en local y en CI.
//
//   node scripts/secrets-scan.mjs               arbol de trabajo (versionado + sin versionar, sin ignorados)
//   node scripts/secrets-scan.mjs --history     ademas el historial de git (CI)
//   node scripts/secrets-scan.mjs --install     descarga gitleaks fijado y verificado por SHA-256 si falta
//
// Motor: gitleaks con .gitleaks.toml (GITLEAKS_BIN, PATH o node_modules/.cache/gitleaks).
// Si no hay gitleaks y no se pidio --install, usa un escaner interno con un subconjunto de
// patrones (sin Docker ni descargas) y lo avisa: es un respaldo local, no reemplaza a gitleaks.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const GITLEAKS_VERSION = "8.28.0";
const ASSETS = {
  "linux-x64": {
    file: `gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz`,
    sha256: "a65b5253807a68ac0cafa4414031fd740aeb55f54fb7e55f386acb52e6a840eb",
    bin: "gitleaks",
  },
  "win32-x64": {
    file: `gitleaks_${GITLEAKS_VERSION}_windows_x64.zip`,
    sha256: "da6458e8864af553807de1c46a7a8eac0880bd6b99ba56288e87e86a45af884f",
    bin: "gitleaks.exe",
  },
};

const root = join(fileURLToPath(import.meta.url), "..", "..");
const args = new Set(process.argv.slice(2));
const cacheDir = join(root, "node_modules", ".cache", "gitleaks", GITLEAKS_VERSION);
const isWin = process.platform === "win32";

function run(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, { cwd: root, encoding: "utf8", ...opts });
}

function findGitleaks() {
  if (process.env.GITLEAKS_BIN && existsSync(process.env.GITLEAKS_BIN)) {
    return process.env.GITLEAKS_BIN;
  }
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (asset) {
    const cached = join(cacheDir, asset.bin);
    if (existsSync(cached)) return cached;
  }
  const probe = run(isWin ? "where" : "which", ["gitleaks"]);
  if (probe.status === 0) return probe.stdout.split(/\r?\n/)[0].trim();
  return null;
}

async function installGitleaks() {
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error(`Sin binario fijado para ${process.platform}-${process.arch}`);
  mkdirSync(cacheDir, { recursive: true });
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${asset.file}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Descarga fallida (${res.status}) de ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  const digest = createHash("sha256").update(data).digest("hex");
  if (digest !== asset.sha256) {
    throw new Error(`SHA-256 inesperado para ${asset.file}: ${digest}`);
  }
  const archive = join(cacheDir, asset.file);
  writeFileSync(archive, data);
  // Ruta relativa + cwd: el tar de Git Bash interpreta "C:" como host remoto.
  // En Windows el asset es .zip: hace falta bsdtar del sistema (el tar de Git Bash no lee zip).
  const tarBin =
    process.platform === "win32"
      ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
      : "tar";
  const extract = run(tarBin, ["-xf", asset.file], { cwd: cacheDir });
  if (extract.status !== 0) throw new Error(`No se pudo extraer: ${extract.stderr}`);
  return join(cacheDir, asset.bin);
}

// --- Respaldo interno (subconjunto de patrones) ---------------------------------------------
const PATTERNS = [
  ["Clave privada", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["Token de GitHub", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Token de Slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["Clave live de Stripe", /\b[sr]k_live_[A-Za-z0-9]{20,}\b/],
  ["Token de Mercado Pago", /\b(?:APP_USR|TEST)-\d{8,}-\d{6}-[a-f0-9]{32}-\d+\b/],
  ["API key de Resend", /\bre_[A-Za-z0-9]{20,}\b/],
  ["URL de Cloudinary con secreto", /cloudinary:\/\/\d+:[A-Za-z0-9_-]{15,}@/],
  [
    "URL con credenciales",
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s:@/]{8,}@(?!localhost|127\.0\.0\.1)[^\s/]+/i,
  ],
  [
    "Asignacion de secreto",
    /\b[A-Za-z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_?KEY|PRIVATE_KEY)[A-Za-z0-9_]*\s*[:=]\s*["']?(?![A-Z][A-Z0-9_]*\.[A-Za-z])[A-Za-z0-9/+_=.-]{20,}["']?/i,
  ],
];
// Alineado con .gitleaks.toml: archivos exactos, nunca carpetas de codigo enteras.
const SKIP_FILE = new RegExp(
  [
    "^pnpm-lock\\.yaml$",
    "^(?:node_modules|\\.turbo)/",
    "^(?:apps|packages|infra|tests)/[^/]+/(?:node_modules|\\.next(?:-[a-z0-9-]+)?|\\.turbo|dist|coverage)/",
    "^\\.claude/worktrees/",
    "^scripts/demo/\\.state/",
    "^scripts/demo/\\.state-gestion/",
    "^scripts/demo/gestion/credenciales\\.json$",
    "^apps/[^/]+/\\.env\\.local$",
    "^apps/smartprop/\\.impeccable/questions/",
    "^infra/fakes/src/services\\.ts$",
    "^tests/shared/src/index\\.ts$",
    // Solo del respaldo: sus defaults de prueba (`${VAR:-test-local-...}`) son un falso positivo
    // del patron generico; gitleaks los acepta sin excepcion.
    "^docker-compose(?:\\.test)?\\.yml$",
    "\\.(?:png|jpe?g|webp|ico|pdf|docx|woff2?)$",
  ].join("|"),
);
// Los .env.example se escanean completos (sin excepcion), igual que en .gitleaks.toml.

function fallbackScan() {
  const list = run("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  if (list.status !== 0) throw new Error(`git ls-files fallo: ${list.stderr}`);
  const findings = [];
  for (const file of list.stdout.split("\0").filter(Boolean)) {
    if (SKIP_FILE.test(file)) continue;
    const abs = join(root, file);
    if (!existsSync(abs)) continue;
    let text;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    text.split(/\r?\n/).forEach((line, i) => {
      for (const [name, re] of PATTERNS) {
        if (re.test(line)) findings.push(`${relative(root, abs)}:${i + 1}  ${name}`);
      }
    });
  }
  return findings;
}

// --- Principal -------------------------------------------------------------------------------
let bin = findGitleaks();
if (!bin && args.has("--install")) bin = await installGitleaks();

if (bin) {
  const config = join(root, ".gitleaks.toml");
  const common = ["--config", config, "--no-banner", "--redact", "--verbose"];
  console.log(`[secrets] gitleaks ${GITLEAKS_VERSION} (${bin})`);
  let failed = false;
  const tree = run(bin, ["dir", ".", ...common], { stdio: "inherit" });
  if (tree.status !== 0) failed = true;
  if (args.has("--history")) {
    const history = run(bin, ["git", ".", ...common], { stdio: "inherit" });
    if (history.status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

console.warn(
  "[secrets] gitleaks no encontrado: uso el escaner interno (subconjunto de patrones).\n" +
    "          Para el motor completo: `pnpm secrets -- --install` o defini GITLEAKS_BIN.",
);
const findings = fallbackScan();
if (findings.length > 0) {
  console.error("[secrets] posibles secretos:");
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log("[secrets] sin hallazgos (escaner interno).");
