import { ROUTES } from "@/config/routes";

export const BRAND = {
  name: "SmartProp",
  company: "Smart Business",
  tagline: "El sitio web y el panel de gestión para tu inmobiliaria",
} as const;

/** Rutas del sitio comercial (relativas al basePath `/smartprop`). Unica lista: nav, sitemap y pruebas. */
export const COMMERCIAL_PATHS = {
  home: "/",
  plans: "/planes",
  howItWorks: "/como-funciona",
  contact: "/contacto",
  privacy: "/privacidad",
} as const;

export type CommercialPath = (typeof COMMERCIAL_PATHS)[keyof typeof COMMERCIAL_PATHS];

export const COMMERCIAL_NAV: readonly { href: CommercialPath; label: string }[] = [
  { href: COMMERCIAL_PATHS.home, label: "Inicio" },
  { href: COMMERCIAL_PATHS.howItWorks, label: "Cómo funciona" },
  { href: COMMERCIAL_PATHS.plans, label: "Planes" },
  { href: COMMERCIAL_PATHS.contact, label: "Contacto" },
];

export const LOGIN_LINK = { href: ROUTES.login, label: "Ingresar" } as const;
export const DEMO_CTA = {
  href: COMMERCIAL_PATHS.contact,
  label: "Pedí una demo del panel",
} as const;
