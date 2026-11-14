import { randomUUID } from "node:crypto";
import { expect } from "../fixtures";
import { URLS } from "../environment";
import type { Api } from "./api";
import { envelope } from "./api";
import { loginAs } from "./catalog";
import type { TestDb } from "./db";
import {
  createPublishable,
  publish,
  setLicense,
  transition,
  type Draft,
  type DraftOptions,
} from "./inventory";
import type { World } from "./world";

export { OMEGA, omegaSiteConfig } from "./omega-config";

export const omegaUrl = (): string => URLS.siteF;

export interface OmegaListing extends Draft {
  slug: { es: string; pt?: string };
  operation: "sale" | "rent";
}

export interface PtTranslation {
  title: string;
  description?: string;
  status: "draft" | "approved";
}

const slugIn = async (db: TestDb, listingId: string, locale: "es" | "pt"): Promise<string> =>
  (
    await db.one<{ slug: string }>(
      `SELECT "slug" FROM "ListingTranslation" WHERE "listingId" = $1 AND "locale" = $2`,
      [listingId, locale],
    )
  ).slug;

interface CurrentPrice {
  priceAmount: number;
  priceCurrency?: "USD" | "ARS";
  priceVisible?: boolean;
  isFeatured?: boolean;
}

/** Carga o cambia la traduccion al portugues de una publicacion (la persona la escribe y la aprueba; sin IA). */
export async function putPortuguese(
  api: Api,
  token: string,
  listingId: string,
  current: CurrentPrice,
  pt: PtTranslation,
): Promise<void> {
  const result = await api.put(`/api/v1/listings/${listingId}`, {
    token,
    data: {
      priceAmount: current.priceAmount,
      priceCurrency: current.priceCurrency ?? "USD",
      priceVisible: current.priceVisible ?? true,
      // El PUT reemplaza los campos comerciales (los que no viajan vuelven a su valor por defecto): se repiten.
      isFeatured: current.isFeatured ?? false,
      translations: [
        {
          locale: "pt",
          title: pt.title,
          description:
            pt.description ?? "Casa ampla em bairro tranquilo, com piscina e churrasqueira.",
          status: pt.status,
        },
      ],
    },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

/**
 * Publicacion de Omega: en espanol y, si se pide, con su traduccion al portugues en el estado indicado. Con `final`
 * se cierra o pausa despues de publicar.
 */
export async function seedOmegaListing(
  { api, world, db }: { api: Api; world: World; db: TestDb },
  options: DraftOptions & { pt?: PtTranslation; final?: "closed" | "paused" } = {},
): Promise<OmegaListing> {
  const tenant = world.tenants.F;
  await setLicense(db, tenant.id);
  const token = await loginAs(api, world, tenant.owner);
  const { pt, final, ...draftOptions } = options;
  const price = draftOptions.priceAmount ?? 14_500_000;
  const draft = await createPublishable(api, token, { ...draftOptions, priceAmount: price });
  if (pt) {
    await putPortuguese(
      api,
      token,
      draft.listingId,
      {
        priceAmount: price,
        ...(draftOptions.priceVisible !== undefined
          ? { priceVisible: draftOptions.priceVisible }
          : {}),
        ...(draftOptions.isFeatured !== undefined ? { isFeatured: draftOptions.isFeatured } : {}),
      },
      pt,
    );
  }
  await publish(api, token, draft.listingId);
  if (final === "closed") {
    const closed = await transition(api, token, draft.listingId, { to: "closed", reason: "sold" });
    expect(closed.status, JSON.stringify(envelope(closed))).toBe(200);
  } else if (final === "paused") {
    const paused = await transition(api, token, draft.listingId, { to: "paused" });
    expect(paused.status).toBe(200);
  }
  return {
    ...draft,
    operation: draftOptions.operation ?? "sale",
    slug: {
      es: await slugIn(db, draft.listingId, "es"),
      ...(pt ? { pt: await slugIn(db, draft.listingId, "pt") } : {}),
    },
  };
}

export const OPERATION_PT = { sale: "venda", rent: "aluguel" } as const;

/** URL del detalle de Omega en un idioma (principal sin prefijo; pt con `/pt` y la operacion traducida). */
export function omegaDetailUrl(listing: OmegaListing, locale: "es" | "pt"): string {
  if (locale === "es") {
    return `${omegaUrl()}/${listing.operation === "sale" ? "venta" : "alquiler"}/${listing.slug.es}`;
  }
  return `${omegaUrl()}/pt/${OPERATION_PT[listing.operation]}/${listing.slug.pt ?? listing.slug.es}`;
}

export const uniqueOmegaTitle = (label: string): string =>
  `${label} ${randomUUID().slice(0, 8)} con quincho`;
