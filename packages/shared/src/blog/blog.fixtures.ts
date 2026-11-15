/**
 * Datos de prueba del blog. No se exporta por el índice ni se compila a `dist`
 * (`tsconfig.build.json` excluye `*.fixtures.ts`).
 */
import { LISTING_ID, OTHER_TENANT_ID, TENANT_ID } from "../site/site.fixtures.js";

export { LISTING_ID, OTHER_TENANT_ID, TENANT_ID };
export const POST_ID = "6c5e1f4b-8a7d-4e9b-8d0f-4a5b6c7d8e9f";
export const POST_ID_2 = "7d6f2a5c-9b8e-4f0c-9e1a-5b6c7d8e9f0a";
export const USER_ID = "8e7a3b6d-0c9f-4a1d-8f2b-6c7d8e9f0a1b";
export const NOW = "2026-11-12T15:00:00.000Z";

export const COVER_ID = `smartprop/${TENANT_ID}/blog/portada-valor-casa`;
export const BODY_IMAGE_ID = `smartprop/${TENANT_ID}/blog/plano-casa`;
export const OTHER_TENANT_IMAGE_ID = `smartprop/${OTHER_TENANT_ID}/blog/plano-casa`;

const LOREM =
  "Calcular el valor de una casa en 2026 requiere mirar propiedades comparables de la zona, el estado de conservación y la demanda actual del barrio.";

/** Un documento que usa TODOS los nodos y marcas de la lista blanca. Cada llamada devuelve una copia nueva. */
export function validDoc(): Record<string, unknown> {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Primero, comparables" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: LOREM },
          { type: "hardBreak" },
          { type: "text", text: "negrita", marks: [{ type: "bold" }] },
          { type: "text", text: " y " },
          { type: "text", text: "cursiva", marks: [{ type: "italic" }] },
          {
            type: "text",
            text: "nuestro sitio",
            marks: [
              { type: "bold" },
              {
                type: "link",
                attrs: { href: "https://inmobiliariamohr.com.ar/contacto", target: "_blank" },
              },
            ],
          },
        ],
      },
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Pasos" }] },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Uno" }] }],
          },
          {
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Dos" }] },
              {
                type: "orderedList",
                attrs: { start: 1 },
                content: [
                  {
                    type: "listItem",
                    content: [
                      { type: "paragraph", content: [{ type: "text", text: "Dos punto uno" }] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "blockquote",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Una cita." }] }],
      },
      { type: "horizontalRule" },
      { type: "image", attrs: { cloudinaryId: BODY_IMAGE_ID, alt: "Plano de la casa" } },
      { type: "listingCard", attrs: { listingId: LISTING_ID } },
      { type: "paragraph" },
    ],
  };
}

/** Texto de contenido suficiente para publicar (>= 100 caracteres). */
export function publishableDoc(): Record<string, unknown> {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: `${LOREM} ${LOREM}` }] }],
  };
}

export function publishableTranslation(
  locale: "es" | "en" | "pt" = "es",
  overrides: Record<string, unknown> = {},
) {
  return {
    locale,
    title: "Cómo calcular el valor de tu casa en 2026",
    excerpt: "Una guía corta para tasar tu propiedad con datos reales del mercado.",
    metaTitle: null,
    metaDescription: null,
    coverAlt: "Frente de una casa con jardín",
    contentJson: publishableDoc(),
    status: "draft" as "draft" | "approved",
    ...overrides,
  };
}
