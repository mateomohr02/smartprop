import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Maquetas vivas del producto para el sitio comercial: HTML y CSS con el mismo sistema visual del panel, no capturas.
 * Todo el contenido es de ejemplo (la barra lo dice) y decorativo para lectores de pantalla: el texto de la pagina
 * ya cuenta lo mismo. Sin cifras reales ni clientes.
 */

function MockFrame({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string | undefined;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none select-none overflow-hidden rounded-lg border border-border bg-background text-foreground",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5">
        <span className="truncate text-xs font-medium">{title}</span>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[0.6875rem] text-muted-foreground">
          Datos de ejemplo
        </span>
      </div>
      {children}
    </div>
  );
}

/** Fachada simple en tonos de marca: stand-in de la foto de una propiedad. */
function Facade({ tone, className }: { tone: "a" | "b" | "c"; className?: string }) {
  const palette = {
    a: { sky: "#e6eef7", wall: "#3a6ea5", roof: "#004e98" },
    b: { sky: "#eeedea", wall: "#474747", roof: "#070707" },
    c: { sky: "#e6eef7", wall: "#8fb0d3", roof: "#3a6ea5" },
  }[tone];
  return (
    <svg
      viewBox="0 0 160 100"
      preserveAspectRatio="xMidYMid slice"
      className={cn("block w-full", className)}
      focusable="false"
    >
      <rect width="160" height="100" fill={palette.sky} />
      <rect x="0" y="82" width="160" height="18" fill="#d9d7d1" />
      <rect x="34" y="38" width="92" height="46" fill={palette.wall} />
      <path d="M26 40 L80 12 L134 40 Z" fill={palette.roof} />
      <rect x="72" y="58" width="16" height="26" fill="#ffffff" />
      <rect x="44" y="50" width="16" height="14" fill="#ffffff" />
      <rect x="100" y="50" width="16" height="14" fill="#ffffff" />
    </svg>
  );
}

const BARS = [38, 52, 44, 61, 49, 70, 58, 66, 74, 62, 81, 92] as const;

function Bars({
  className,
  highlight = BARS.length - 1,
}: {
  className?: string | undefined;
  highlight?: number;
}) {
  return (
    <div className={cn("flex items-end gap-1.5", className)}>
      {BARS.map((height, index) => (
        <span
          key={index}
          className={cn("flex-1 rounded-sm", index === highlight ? "bg-primary" : "bg-primary/25")}
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  );
}

function Kpi({
  label,
  value,
  note,
  className,
}: {
  label: string;
  value: string;
  note?: string;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-md border border-border bg-surface p-3", className)}>
      <p className="truncate text-[0.6875rem] text-muted-foreground">{label}</p>
      <p className="num mt-1 text-2xl font-semibold leading-none">{value}</p>
      {note ? <p className="num mt-1.5 text-[0.6875rem] font-medium text-ok">{note}</p> : null}
    </div>
  );
}

const LEADS = [
  {
    name: "Ana P.",
    detail: "Casa 3 ambientes",
    when: "hace 5 min",
    tone: "neutral",
    state: "Nueva",
  },
  {
    name: "Martín R.",
    detail: "Departamento centro",
    when: "hace 2 h",
    tone: "warn",
    state: "Contactado",
  },
  {
    name: "Sofía G.",
    detail: "Local sobre avenida",
    when: "ayer",
    tone: "ok",
    state: "Visita agendada",
  },
  {
    name: "Diego L.",
    detail: "Casa con jardín",
    when: "ayer",
    tone: "muted",
    state: "Seguimiento",
  },
] as const;

function LeadRow({ lead }: { lead: (typeof LEADS)[number] }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
        {lead.name.charAt(0)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.8125rem] font-medium">{lead.name}</p>
        <p className="truncate text-[0.6875rem] text-muted-foreground">
          {lead.detail} · {lead.when}
        </p>
      </div>
      <Badge tone={lead.tone} className="shrink-0 text-[0.6875rem]">
        {lead.state}
      </Badge>
    </div>
  );
}

/** Inicio del panel: indicadores, visitas y consultas recientes. */
export function PanelHomeMock({ className }: { className?: string }) {
  return (
    <MockFrame title="Panel · Inicio" className={className}>
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Kpi label="Propiedades activas" value="25" note="de 29 cargadas" />
          <Kpi label="Visitas, 7 días" value="1.248" note="+12 % vs. semana previa" />
          <Kpi label="Consultas nuevas" value="18" className="hidden sm:block" />
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <p className="text-[0.6875rem] text-muted-foreground">Visitas por mes</p>
          <Bars className="mt-3 h-24" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-medium">Consultas recientes</p>
          {LEADS.slice(0, 2).map((lead) => (
            <LeadRow key={lead.name} lead={lead} />
          ))}
        </div>
      </div>
    </MockFrame>
  );
}

const LISTINGS = [
  { tone: "a", price: "USD 128.000", place: "Barrio Norte", facts: "3 amb · 2 baños · 95 m²" },
  { tone: "c", price: "$ 540.000 / mes", place: "Centro", facts: "2 amb · 1 baño · 58 m²" },
] as const;

/** El sitio propio de una inmobiliaria: buscador y tarjetas de propiedad. */
export function SiteMock({ className }: { className?: string }) {
  return (
    <MockFrame title="www.tu-inmobiliaria.com.ar" className={className}>
      <div className="space-y-3 bg-surface p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-primary">Tu Inmobiliaria</span>
          <span className="hidden gap-3 text-[0.6875rem] text-muted-foreground sm:flex">
            <span>Propiedades</span>
            <span>Blog</span>
            <span>Contacto</span>
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {["Venta", "Casa", "Barrio Norte"].map((value) => (
            <div
              key={value}
              className="truncate rounded-md border border-border bg-background px-2.5 py-2 text-[0.6875rem]"
            >
              {value}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {LISTINGS.map((item) => (
            <div key={item.price} className="overflow-hidden rounded-md border border-border">
              <Facade tone={item.tone} className="h-24" />
              <div className="space-y-0.5 p-2.5">
                <p className="num truncate text-[0.8125rem] font-semibold">{item.price}</p>
                <p className="truncate text-[0.6875rem] text-muted-foreground">{item.place}</p>
                <p className="num truncate text-[0.6875rem] text-muted-foreground">{item.facts}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </MockFrame>
  );
}

/** El CRM: lista de consultas con su estado. */
export function LeadsMock({ className }: { className?: string }) {
  return (
    <MockFrame title="Panel · Consultas" className={className}>
      <div className="space-y-2 p-4">
        {LEADS.map((lead) => (
          <LeadRow key={lead.name} lead={lead} />
        ))}
      </div>
    </MockFrame>
  );
}

const FUNNEL = [
  { label: "Visitas a la propiedad", value: "120", width: "100%" },
  { label: "Consultas", value: "48", width: "40%" },
  { label: "Visitas agendadas", value: "21", width: "18%" },
] as const;

/** Las metricas: una serie destacada y el recorrido de una propiedad. */
export function MetricsMock({ className }: { className?: string }) {
  return (
    <MockFrame title="Panel · Métricas" className={className}>
      <div className="space-y-3 p-4">
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[0.6875rem] text-muted-foreground">Visitas por semana</p>
            <Badge tone="ok" className="num text-[0.6875rem]">
              +12 %
            </Badge>
          </div>
          <Bars className="mt-3 h-28" />
        </div>
        <div className="space-y-2 rounded-md border border-border bg-surface p-3">
          <p className="text-[0.6875rem] text-muted-foreground">Recorrido de una propiedad</p>
          {FUNNEL.map((step) => (
            <div key={step.label} className="space-y-1">
              <div className="flex justify-between gap-2 text-[0.6875rem]">
                <span className="truncate">{step.label}</span>
                <span className="num font-medium">{step.value}</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: step.width }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </MockFrame>
  );
}
