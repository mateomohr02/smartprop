import type { BeaconEvent } from "@smartprop/shared/metrics";
import { TRACK_EVENT, type TrackRequest } from "./emit";
import { BeaconQueue } from "./queue";
import { sendEvents, sendSearch } from "./transport";
import { resolveVisit, withVisitSignals, type Visit } from "./visit";

/**
 * Beacon de metricas propias del navegador (D3, L05, RT-07): sin cookies, sin storage, sin IP ni identificadores.
 * Se descarga DESPUES de que la pagina carga (`metrics-beacon.tsx`) para no tocar el LCP ni el TBT, y vive en un
 * chunk aparte. Solo TIPOS de `@smartprop/shared` (nada de Zod en el navegador): el servidor valida cada lote.
 *
 *  - `page_view` cuando la pagina estuvo VISIBLE >= 1 s (una pestana en segundo plano no cuenta);
 *  - `property_view` junto con la vista del detalle;
 *  - `section_view` cuando un bloque (`[data-section]`) entra en pantalla, una vez por visita;
 *  - clicks: cualquier elemento con `data-track="whatsapp_click|instagram_click|phone_click|contact_click|property_share"`;
 *  - en una nota del blog: `post_view` junto con la vista, y los clicks `data-track="post_interaction|post_share"`
 *    (tarjetas y CTAs de la nota, compartir; D5) con el `postId` de la pagina (nunca con `listingId`);
 *  - `lead_submit` cuando el formulario lo informa (`emit.ts`);
 *  - `search_impression` (D34) con los ids de las publicaciones de cada pagina de resultados;
 *  - `page_view` lleva `entry` (D33): `true` solo en la entrada al sitio (ver `isEntryVisit`).
 * Las senales de origen (UTM, tipo de click id, host del referrer) se calculan en la entrada y, en memoria, acompanan a
 * los eventos posteriores de esa carga (`visit.ts`), salvo `search_impression`.
 * Un fallo en cualquier punto se ignora: el beacon jamas rompe la pagina.
 */
export interface BeaconPage {
  pageType: BeaconEvent["pageType"];
  locale: BeaconEvent["locale"];
  listingId?: string | undefined;
  /** Solo en la nota del blog (`post_detail`): lo piden los eventos `post_*`. */
  postId?: string | undefined;
}

const CLICK_TYPES: ReadonlySet<string> = new Set([
  "whatsapp_click",
  "instagram_click",
  "phone_click",
  "contact_click",
  "property_share",
  "post_interaction",
  "post_share",
]);
const POST_CLICK_TYPES: ReadonlySet<string> = new Set(["post_interaction", "post_share"]);
const VIEW_VISIBLE_MS = 1_000;
const SECTION_VISIBLE_RATIO = 0.5;

let queue: BeaconQueue<BeaconEvent> | null = null;
let current: BeaconPage | null = null;
let globalListeners = false;
/** D33: el documento ya tuvo su primera pagina (las siguientes son navegaciones del cliente: no son entradas). */
let documentStarted = false;
/** La visita de esta carga (D33/D34), calculada en la primera pagina; en memoria, nunca en storage. */
let visit: Visit | undefined;
const sectionsSeen = new Set<string>();
const searchesSent = new Set<string>();

function enqueue(event: BeaconEvent, flushNow = false): void {
  queue ??= new BeaconQueue<BeaconEvent>((batch) => sendEvents(batch));
  queue.push(withVisitSignals(event, visit));
  if (flushNow) queue.flush();
}

function base(page: BeaconPage): Pick<BeaconEvent, "pageType" | "locale"> {
  return { pageType: page.pageType, locale: page.locale };
}

/**
 * Evento de un click con `data-track`, o `null` si no corresponde. Un evento de nota (`post_interaction`,
 * `post_share`) exige `postId` y no lleva `listingId`; uno de propiedad, al reves (contrato de `shared`).
 */
export function buildClickEvent(page: BeaconPage, type: string): BeaconEvent | null {
  if (!CLICK_TYPES.has(type)) return null;
  if (POST_CLICK_TYPES.has(type)) {
    return page.postId
      ? { ...base(page), type: type as BeaconEvent["type"], postId: page.postId }
      : null;
  }
  return {
    ...base(page),
    type: type as BeaconEvent["type"],
    ...(page.listingId ? { listingId: page.listingId } : {}),
  };
}

function onClick(event: Event): void {
  const page = current;
  if (!page) return;
  const target = event.target;
  const element = target instanceof Element ? target.closest("[data-track]") : null;
  const type = element?.getAttribute("data-track");
  if (!type) return;
  const click = buildClickEvent(page, type);
  // Un click puede abandonar la pagina (WhatsApp, llamada): se manda de inmediato.
  if (click) enqueue(click, true);
}

function onTrack(event: Event): void {
  const page = current;
  const detail = (event as CustomEvent<TrackRequest>).detail;
  if (!page || detail?.type !== "lead_submit") return;
  const listingId = detail.listingId ?? page.listingId;
  enqueue({ ...base(page), type: "lead_submit", ...(listingId ? { listingId } : {}) }, true);
}

function attachGlobalListeners(): void {
  if (globalListeners) return;
  globalListeners = true;
  document.addEventListener("click", onClick, { capture: true, passive: true });
  window.addEventListener(TRACK_EVENT, onTrack);
  const flush = () => queue?.flush();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
}

/** `PerformanceNavigationTiming.type` de la carga actual, si el navegador lo informa. */
function navigationType(): string | undefined {
  try {
    const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    return entry?.type;
  } catch {
    return undefined;
  }
}

function viewEvents(page: BeaconPage, initialPage: boolean): BeaconEvent[] {
  // La entrada se decide una vez por carga; una pagina interna (navegacion del cliente) nunca lo es.
  const entry = initialPage && visit?.entry === true;
  const view: BeaconEvent = {
    ...base(page),
    type: "page_view",
    // D33: `entry` distingue la visita (entrada al sitio) de las paginas vistas dentro de ella.
    entry,
    ...(page.listingId ? { listingId: page.listingId } : {}),
    // Las senales viajan en la entrada; las paginas internas las reciben de `enqueue` (`withVisitSignals`).
    ...(entry && visit?.signals ? { signals: visit.signals } : {}),
  };
  const events = [view];
  if (page.pageType === "property_detail" && page.listingId) {
    events.push({ ...base(page), type: "property_view", listingId: page.listingId });
  }
  if (page.pageType === "post_detail" && page.postId) {
    events.push({ ...base(page), type: "post_view", postId: page.postId });
  }
  return events;
}

function observeSections(page: BeaconPage): () => void {
  if (typeof IntersectionObserver === "undefined") return () => undefined;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const section = (entry.target as HTMLElement).dataset.section;
        if (!section || sectionsSeen.has(section) || !entry.isIntersecting) continue;
        // Un bloque mas alto que la pantalla nunca llega al 50 % de si mismo: cuenta tambien si ocupa la mitad del alto.
        const enough =
          entry.intersectionRatio >= SECTION_VISIBLE_RATIO ||
          entry.intersectionRect.height >= window.innerHeight * SECTION_VISIBLE_RATIO;
        if (!enough) continue;
        sectionsSeen.add(section);
        enqueue({
          ...base(page),
          type: "section_view",
          section: section as BeaconEvent["section"],
        });
        observer.unobserve(entry.target);
      }
    },
    { threshold: [0, 0.25, SECTION_VISIBLE_RATIO] },
  );
  for (const element of document.querySelectorAll("[data-section]")) observer.observe(element);
  return () => observer.disconnect();
}

/**
 * Arranca el beacon para la pagina que se acaba de montar y devuelve la funcion que lo detiene (al desmontar la
 * pagina en una navegacion del cliente). Una pagina nueva en la misma carga reusa la cola y los listeners.
 */
export function startBeacon(page: BeaconPage): () => void {
  current = page;
  attachGlobalListeners();
  // La primera pagina que el beacon ve en esta carga del documento; las siguientes llegan por navegacion del cliente.
  const initialPage = !documentStarted;
  documentStarted = true;
  if (initialPage) {
    visit = resolveVisit({
      initialPage,
      search: location.search,
      referrer: document.referrer,
      hostname: location.hostname,
      navigationType: navigationType(),
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let sent = false;
  const arm = () => {
    if (sent || timer !== undefined || document.visibilityState !== "visible") return;
    timer = setTimeout(() => {
      timer = undefined;
      sent = true;
      for (const event of viewEvents(page, initialPage)) enqueue(event);
    }, VIEW_VISIBLE_MS);
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      clearTimeout(timer);
      timer = undefined;
    } else arm();
  };
  document.addEventListener("visibilitychange", onVisibility);
  arm();
  const stopSections = observeSections(page);

  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    stopSections();
    if (current === page) current = null;
  };
}

/**
 * D34: las publicaciones que mostro una pagina de resultados (`search_impression`). Se manda una vez por pagina
 * renderizada: el componente que lo pide se monta una vez por pagina y no re-envia en un re-render.
 */
export function reportImpression(event: BeaconEvent): void {
  enqueue(event);
}

/** Una busqueda del listado (`PublicSearchEvent`): una vez por combinacion y por carga. */
export function reportSearch(search: unknown): void {
  const key = JSON.stringify(search);
  if (searchesSent.has(key)) return;
  searchesSent.add(key);
  sendSearch(search);
}
