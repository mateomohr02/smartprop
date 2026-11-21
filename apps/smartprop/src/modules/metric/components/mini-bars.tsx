import { barHeights, highlightIndex, type ChartPoint } from "../lib/chart";

/**
 * Minibarra de la tarjeta de visitas (movil): las ultimas barras del periodo, la del periodo actual (la ultima con visitas) en metal y el resto en azul
 * claro. Decorativa (`aria-hidden`): el numero y la tabla del grafico completo dicen lo mismo.
 */
export function MiniBars({
  points,
  onDark = false,
}: {
  points: readonly ChartPoint[];
  onDark?: boolean;
}) {
  const last = points.slice(-7);
  // Con menos de 3 puntos (p. ej. "Diario" con pocos dias) quedaria un solo palito: no se dibuja nada.
  // Tampoco si solo una barra tiene valor: seria el mismo palito solo.
  if (last.length < 3 || last.filter((point) => point.value > 0).length < 2) return null;
  const heights = barHeights(last.map((point) => point.value));
  const current = highlightIndex(last.map((point) => point.value));
  return (
    <div aria-hidden="true" className="mt-4 flex h-14 items-end gap-1.5 lg:hidden">
      {last.map((point, index) => (
        <div
          key={`${point.label}-${index}`}
          className={`min-w-0 flex-1 rounded-t-md ${
            index === current
              ? onDark
                ? "bg-white"
                : "bg-metal"
              : onDark
                ? "bg-white/30"
                : "bg-brand-100"
          }`}
          style={{ height: `${heights[index] ?? 0}%` }}
        />
      ))}
    </div>
  );
}
