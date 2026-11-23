import { formatCount, formatPercent } from "../lib/format";

export interface ShareBarItem {
  key: string;
  label: string;
  value: number;
}

/**
 * Lista de barras horizontales para repartos (canal, campana, tipo de pagina). Cada fila lleva el numero y el
 * porcentaje como texto: las barras son decorativas (`aria-hidden`), el dato nunca depende del color ni del largo.
 */
export function ShareBars({ items, caption }: { items: readonly ShareBarItem[]; caption: string }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const max = Math.max(0, ...items.map((item) => item.value));
  return (
    <ul aria-label={caption} className="space-y-2.5 text-sm">
      {items.map((item) => {
        const share = formatPercent(item.value, total);
        return (
          <li key={item.key} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">{item.label}</span>
              <span className="num shrink-0 text-muted-foreground">
                <strong className="font-semibold text-foreground">{formatCount(item.value)}</strong>
                {share ? ` · ${share}` : ""}
              </span>
            </div>
            <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-brand-100">
              <div
                className="h-full rounded-full bg-primary"
                style={{
                  width: `${max === 0 ? 0 : Math.max(2, Math.round((item.value / max) * 100))}%`,
                }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
