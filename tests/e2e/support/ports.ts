import { createServer } from "node:net";

/**
 * Puertos del arnes E2E, derivados de UNA base (`E2E_PORT_BASE`). Por defecto 4100: los puertos de siempre.
 * Dos corridas simultaneas (otras sesiones o agentes) usan bases distintas separadas por al menos
 * `PORT_RANGE_WIDTH`. Este archivo no importa nada del mundo ni de la app: lo usan el runner (antes de
 * provisionar) y `environment.ts`.
 */
export const E2E_PORT_BASE_ENV = "E2E_PORT_BASE";
export const DEFAULT_PORT_BASE = 4100;
export const HOST = "127.0.0.1";

/** Puerto = base + desplazamiento. Con la base por defecto da 4100, 4101, 4201... como antes. */
export const PORT_OFFSETS = {
  api: 0,
  /** Segunda API (M4-05): mismo `dist/server.js` con la fuente de features leida de un archivo. */
  apiFeatures: 1,
  /** Tercera API (D43): la misma API con Mercado Pago real (cliente HTTP) contra el simulador del servidor de fakes. */
  apiBilling: 2,
  siteA: 101,
  siteB: 102,
  /** Sitio de Omega (F): modo produccion, habla con `apiFeatures`. */
  siteF: 103,
  smartprop: 200,
  /** Segunda instancia del panel (D43): habla con `apiBilling`, para probar cobros contra el simulador de Mercado Pago. */
  smartpropBilling: 201,
  /** Compuerta entre el sitio de A y la API (`support/api-gate.mjs`): retiene respuestas a pedido para provocar carreras de ISR. */
  apiGate: 202,
  /** Servidor de fakes HTTP (infra/fakes): hoy solo se usa su Cloudinary. */
  fakes: 300,
  /** Puerto de depuracion del Chrome de Lighthouse (`pnpm test:lighthouse`): 9341 con la base por defecto. */
  chromeDebug: 5241,
} as const;

export type PortName = keyof typeof PORT_OFFSETS;

/** Ancho del rango de servicios (sin `chromeDebug`, que va aparte). Dos bases deben distar al menos esto. */
export const PORT_RANGE_WIDTH = PORT_OFFSETS.fakes + 1;
const MAX_OFFSET = Math.max(...Object.values(PORT_OFFSETS));
export const MIN_BASE = 1024;
export const MAX_BASE = 65535 - MAX_OFFSET;

export class PortConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortConfigError";
  }
}

/** Lee y valida `E2E_PORT_BASE` (entero entre 1024 y 65535 - el mayor desplazamiento). */
export function resolvePortBase(env: Record<string, string | undefined> = process.env): number {
  const raw = env[E2E_PORT_BASE_ENV];
  if (raw === undefined || raw.trim() === "") return DEFAULT_PORT_BASE;
  const base = Number(raw);
  if (!Number.isInteger(base) || base < MIN_BASE || base > MAX_BASE) {
    throw new PortConfigError(
      `${E2E_PORT_BASE_ENV}="${raw}" no es valida: debe ser un entero entre ${String(MIN_BASE)} y ${String(MAX_BASE)}.`,
    );
  }
  return base;
}

export function portsFor(base: number): Record<PortName, number> {
  return Object.fromEntries(
    Object.entries(PORT_OFFSETS).map(([name, offset]) => [name, base + offset]),
  ) as Record<PortName, number>;
}

// Una base invalida no tira al importar (el runner debe poder mostrar el mensaje): se guarda y `assertPortsFree` la lanza.
let configError: PortConfigError | null = null;
let initialBase = DEFAULT_PORT_BASE;
try {
  initialBase = resolvePortBase();
} catch (error) {
  configError = error as PortConfigError;
}
export const PORT_BASE = initialBase;
export const PORTS: Readonly<Record<PortName, number>> = portsFor(PORT_BASE);

function canListen(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => {
      resolve(false);
    });
    const onListening = (): void => {
      server.close(() => {
        resolve(true);
      });
    };
    if (host === undefined) server.listen(port, onListening);
    else server.listen(port, host, onListening);
  });
}

/**
 * `true` si nadie usa el puerto. Se prueban DOS enlaces: el de loopback (donde escuchan los sitios) y el comodin
 * (donde escucha la API). En Windows un oyente en `0.0.0.0` no impide abrir `127.0.0.1:<puerto>` y uno en
 * `127.0.0.1` no impide abrir el comodin, asi que con uno solo se escapa la mitad de las colisiones.
 */
export async function isPortFree(port: number): Promise<boolean> {
  return (await canListen(port, HOST)) && (await canListen(port));
}

export async function busyPorts(base: number): Promise<{ name: PortName; port: number }[]> {
  const busy: { name: PortName; port: number }[] = [];
  for (const [name, port] of Object.entries(portsFor(base)) as [PortName, number][]) {
    if (!(await isPortFree(port))) busy.push({ name, port });
  }
  return busy;
}

/** Primera base libre (probando de a `PORT_RANGE_WIDTH`+ margen hacia arriba) o `null`. */
export async function suggestFreeBase(from: number, attempts = 40): Promise<number | null> {
  const step = 500;
  for (let i = 1; i <= attempts; i += 1) {
    const candidate = from + i * step;
    if (candidate > MAX_BASE) return null;
    if ((await busyPorts(candidate)).length === 0) return candidate;
  }
  return null;
}

/**
 * Falla ANTES de provisionar nada si algun puerto de la corrida esta ocupado, diciendo cual, que servicio lo
 * usa y que variable cambiar.
 */
export async function assertPortsFree(base: number = PORT_BASE): Promise<void> {
  if (configError) throw configError;
  const busy = await busyPorts(base);
  if (busy.length === 0) return;
  const suggestion = await suggestFreeBase(base);
  throw new PortConfigError(
    [
      `Puertos E2E ocupados (${E2E_PORT_BASE_ENV}=${String(base)}):`,
      ...busy.map(({ name, port }) => `  - ${String(port)} (${name})`),
      "Otra corrida E2E u otro proceso los esta usando.",
      `Elegi otra base con ${E2E_PORT_BASE_ENV}=<puerto>${
        suggestion === null ? "" : ` (por ejemplo ${E2E_PORT_BASE_ENV}=${String(suggestion)})`
      }. Cada corrida reserva ${String(PORT_RANGE_WIDTH)} puertos consecutivos desde la base (mas el de depuracion de Chrome en base+${String(PORT_OFFSETS.chromeDebug)}).`,
    ].join("\n"),
  );
}
