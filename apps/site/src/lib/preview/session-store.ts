import { randomBytes } from "node:crypto";
import type { PublicSitePreviewDto } from "@smartprop/shared/admin";

/** Vida de la sesion de vista previa: alcanza para revisar el borrador y no para dejarlo abierto. */
export const PREVIEW_SESSION_TTL_SECONDS = 15 * 60;
/** Cookie propia de la sesion (httpOnly): lleva SOLO un identificador opaco, nunca el borrador. */
export const PREVIEW_SESSION_COOKIE = "sp_preview";
/** Tope de sesiones vivas por instancia: la vista previa la usa el equipo de SmartProp, no el publico. */
export const MAX_PREVIEW_SESSIONS = 16;

interface Entry {
  draft: PublicSitePreviewDto;
  expiresAt: number;
}

/** Forma valida del identificador (32 bytes en base64url): una cookie con otra forma ni se consulta. */
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * Sesiones de la vista previa, en la MEMORIA de esta instancia: el borrador de un `TenantSite` puede pesar decenas de
 * KiB (los textos legales llegan a 20.000 caracteres por idioma), no entra en una cookie. Consecuencia conocida: en un
 * despliegue con varias instancias, un pedido que cae en otra no encuentra la sesion y ve el sitio publicado con el
 * aviso de "sesion vencida" (se vuelve a abrir desde el panel). Nada del borrador toca la Data Cache ni los tags.
 *
 * El identificador sale de `crypto.randomBytes` (256 bits): no se adivina ni se deriva del token.
 */
export class PreviewSessionStore {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = PREVIEW_SESSION_TTL_SECONDS * 1000,
    private readonly maxEntries = MAX_PREVIEW_SESSIONS,
  ) {}

  create(draft: PublicSitePreviewDto): string {
    this.sweep();
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    const id = randomBytes(32).toString("base64url");
    this.entries.set(id, { draft, expiresAt: this.now() + this.ttlMs });
    return id;
  }

  get(id: string | undefined): PublicSitePreviewDto | null {
    if (id === undefined || !SESSION_ID.test(id)) return null;
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(id);
      return null;
    }
    return entry.draft;
  }

  delete(id: string | undefined): void {
    if (id !== undefined) this.entries.delete(id);
  }

  get size(): number {
    this.sweep();
    return this.entries.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(id);
  }
}

const GLOBAL_KEY = Symbol.for("smartprop.site.previewSessions");

/**
 * Una sola tienda por proceso: el Route Handler que la llena y la pagina que la lee pueden vivir en bundles distintos
 * de Next, asi que el singleton cuelga de `globalThis` (no de una variable del modulo).
 */
export function getPreviewStore(): PreviewSessionStore {
  const holder = globalThis as unknown as Record<symbol, PreviewSessionStore | undefined>;
  holder[GLOBAL_KEY] ??= new PreviewSessionStore();
  return holder[GLOBAL_KEY];
}
