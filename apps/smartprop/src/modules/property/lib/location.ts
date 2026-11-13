import { LOCATION_PATH_SEPARATOR, type LocationSearchResultDto } from "@smartprop/shared";
import type { ComboboxItem } from "@/components/ui/search-combobox";

/** Minusculas y sin acentos, para comparar nombres como los ve una persona ("Las Acácias" = "las acacias"). */
export function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Resultado de la busqueda -> opcion de la lista: el nombre y, debajo, donde queda ("Paraná · Entre Ríos"). */
export function toComboboxItem(result: LocationSearchResultDto): ComboboxItem {
  return {
    id: result.id,
    label: result.name,
    detail: [
      ...(result.matchedAlias ? [`antes "${result.matchedAlias}"`] : []),
      ...result.path.slice(1),
    ].join(LOCATION_PATH_SEPARATOR),
  };
}

/**
 * El resultado de un barrio no trae el id de su localidad, pero su `path` empieza por el barrio y sigue por la
 * ruta de la localidad (`[barrio, localidad, departamento, provincia, pais]`). Un barrio es de la localidad
 * elegida si lo que sigue a su nombre coincide con la ruta de esa localidad. Si la localidad viene de un
 * inmueble ya guardado (sin ruta), alcanza con el nombre. TODO(contracts): con `localityId` en el resultado esto
 * deja de hacer falta.
 */
export function belongsToLocality(
  neighborhood: LocationSearchResultDto,
  locality: { name: string; path: readonly string[] | null },
): boolean {
  const parents = neighborhood.path.slice(1);
  if (locality.path !== null) {
    return (
      parents.length === locality.path.length &&
      parents.every((name, index) => name === locality.path?.[index])
    );
  }
  return parents[0] === locality.name;
}

/** Hay un barrio con el mismo nombre (sin mayusculas ni acentos) entre los resultados. */
export function hasExactName(query: string, results: readonly { name: string }[]): boolean {
  const wanted = normalizeName(query);
  return results.some((result) => normalizeName(result.name) === wanted);
}
