import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

/**
 * Configuracion de la demo local. Todo sale de UNA base de puertos (`DEMO_PORT_BASE`, por defecto 7100: distinta de
 * desarrollo, del Compose de pruebas y del E2E), asi la demo convive con otras sesiones y no pisa nada.
 */
export const PORT_BASE_ENV = "DEMO_PORT_BASE";
export const DEFAULT_PORT_BASE = 7100;
export const HOST = "127.0.0.1";

export const PORT_OFFSETS = {
  api: 0,
  siteNorte: 1,
  siteSur: 2,
  smartprop: 3,
  fakes: 4,
  mp: 5,
  /** D30: sitio de la inmobiliaria real de prueba (solo si se crea). */
  siteReal: 6,
  /** D37: sitio de la inmobiliaria de prueba «SmartProp» (7107 con la base por defecto). */
  siteSmartprop: 7,
  /** D44: sitios de las dos demos publicas nuevas (7108 y 7109 con la base por defecto). */
  siteCosta: 8,
  siteAltos: 9,
  postgres: 10,
  mailpitHttp: 11,
  mailpitSmtp: 12,
} as const;
export type PortName = keyof typeof PORT_OFFSETS;
const MAX_OFFSET = 12;

export class DemoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoError";
  }
}

export function resolveBase(env: Record<string, string | undefined> = process.env): number {
  const raw = env[PORT_BASE_ENV];
  if (raw === undefined || raw.trim() === "") return DEFAULT_PORT_BASE;
  const base = Number(raw);
  if (!Number.isInteger(base) || base < 1024 || base > 65535 - MAX_OFFSET) {
    throw new DemoError(
      `${PORT_BASE_ENV}="${raw}" no es valida: entero entre 1024 y ${String(65535 - MAX_OFFSET)}.`,
    );
  }
  return base;
}

export function portsFor(base: number): Record<PortName, number> {
  return Object.fromEntries(
    Object.entries(PORT_OFFSETS).map(([name, offset]) => [name, base + offset]),
  ) as Record<PortName, number>;
}

function canListen(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => {
      resolve(false);
    });
    const done = (): void => {
      server.close(() => {
        resolve(true);
      });
    };
    if (host === undefined) server.listen(port, done);
    else server.listen(port, host, done);
  });
}

/** Libre = se puede abrir en loopback Y en el comodin (en Windows uno solo deja pasar la mitad de las colisiones). */
export async function isPortFree(port: number): Promise<boolean> {
  return (await canListen(port, HOST)) && (await canListen(port));
}

export async function assertPortsFree(base: number, only?: readonly PortName[]): Promise<void> {
  const busy: string[] = [];
  for (const [name, port] of Object.entries(portsFor(base)) as [PortName, number][]) {
    if (only && !only.includes(name)) continue;
    if (!(await isPortFree(port))) busy.push(`  - ${String(port)} (${name})`);
  }
  if (busy.length > 0) {
    throw new DemoError(
      [
        `Puertos de la demo ocupados (${PORT_BASE_ENV}=${String(base)}):`,
        ...busy,
        `Otra sesion u otro proceso los usa. Elegi otra base: ${PORT_BASE_ENV}=<puerto> (reserva ${String(MAX_OFFSET + 1)} puertos consecutivos).`,
      ].join("\n"),
    );
  }
}

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/**
 * Carpeta del estado local. `DEMO_STATE_DIR` (solo un nombre de carpeta junto al paquete, p. ej. `.state-gestion`) permite una
 * segunda demo con su propio estado (`pnpm demo:gestion`, docs/desarrollo/demo-gestion.md); sin ella, `.state/`.
 */
const STATE_DIR_NAME = /^\.state-[a-z0-9-]+$/.test(process.env["DEMO_STATE_DIR"] ?? "")
  ? (process.env["DEMO_STATE_DIR"] as string)
  : ".state";
export const STATE_DIR = fileURLToPath(new URL(`../${STATE_DIR_NAME}/`, import.meta.url));
/** Proyecto de Compose de la demo. `DEMO_COMPOSE_PROJECT` permite una segunda demo aislada (otra base de puertos Y otro volumen). */
export const COMPOSE_PROJECT = /^[a-z0-9][a-z0-9_-]*$/.test(
  process.env["DEMO_COMPOSE_PROJECT"] ?? "",
)
  ? (process.env["DEMO_COMPOSE_PROJECT"] as string)
  : "smartprop-demo";

export function urlsFor(base: number) {
  const p = portsFor(base);
  return {
    api: `http://${HOST}:${String(p.api)}`,
    // `*.localhost` resuelve a loopback en los navegadores: cada inmobiliaria tiene "su dominio" local.
    siteNorte: `http://norte.localhost:${String(p.siteNorte)}`,
    siteSur: `http://sur.localhost:${String(p.siteSur)}`,
    siteReal: `http://real.localhost:${String(p.siteReal)}`,
    siteSmartprop: `http://smartprop.localhost:${String(p.siteSmartprop)}`,
    siteCosta: `http://costa-norte.localhost:${String(p.siteCosta)}`,
    siteAltos: `http://altos-del-valle.localhost:${String(p.siteAltos)}`,
    smartprop: `http://${HOST}:${String(p.smartprop)}/smartprop`,
    smartpropOrigin: `http://${HOST}:${String(p.smartprop)}`,
    fakes: `http://${HOST}:${String(p.fakes)}`,
    mp: `http://${HOST}:${String(p.mp)}`,
    mailpit: `http://${HOST}:${String(p.mailpitHttp)}`,
  } as const;
}
