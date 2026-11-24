/**
 * Sitios de demo de la landing (D44). Es la UNICA lista: la seccion «Demos» no muestra ningun otro tenant (los de
 * prueba `norte`, `sur` y similares no aparecen). Las URLs no van aca: salen de variables de entorno por demo.
 * Los nombres de las dos inmobiliarias nuevas son de fantasia y los puede cambiar el humano.
 */
export type DemoVariant = "classic" | "editorial" | "essential";

export interface DemoSiteConfig {
  variant: DemoVariant;
  /** Nombre de la inmobiliaria de demo. */
  name: string;
  /** Nombre de la plantilla, tal como lo ve el visitante. */
  templateLabel: string;
  /** El estilo de la plantilla en una linea. */
  style: string;
  /** Vista previa en `public/demos/` (reemplazable por una captura real con el mismo nombre). */
  image: string;
  /** Variable de entorno que trae la URL del sitio de demo. */
  envKey: DemoEnvKey;
}

export type DemoEnvKey =
  | "NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC"
  | "NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL"
  | "NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL";

export const DEMO_SITES: readonly DemoSiteConfig[] = [
  {
    variant: "classic",
    name: "SmartProp",
    templateLabel: "Clásica",
    style: "Profesional y moderna",
    image: "/demos/classic.svg",
    envKey: "NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC",
  },
  {
    variant: "editorial",
    name: "Costa Norte Propiedades",
    templateLabel: "Editorial",
    style: "Tipo revista, con la foto como protagonista",
    image: "/demos/editorial.svg",
    envKey: "NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL",
  },
  {
    variant: "essential",
    name: "Altos del Valle",
    templateLabel: "Esencial",
    style: "Minimalista y directa",
    image: "/demos/essential.svg",
    envKey: "NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL",
  },
];

export const DEMOS_COPY = {
  title: "Mirá cómo queda el sitio de una inmobiliaria",
  lead: "Tres sitios de demostración, uno por plantilla. Recorrelos como lo haría un cliente tuyo: propiedades, fichas y contacto.",
  viewLabel: "Ver sitio de demo",
  comingSoon: "Próximamente",
  panelNote: "¿Querés ver el panel por dentro?",
  panelLink: "Pedí una demo del panel",
} as const;
