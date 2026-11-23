/**
 * D40: repite el orden y los filtros por columna (`sort`, `f.<columna>`) como campos ocultos de un formulario GET,
 * así buscar o cambiar un filtro de arriba no los pierde. `qs` es la query canónica de la tabla.
 */
export function TableStateFields({ qs }: { qs: string }) {
  if (qs === "") return null;
  return (
    <>
      {[...new URLSearchParams(qs).entries()].map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}
