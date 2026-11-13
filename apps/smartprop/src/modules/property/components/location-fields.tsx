"use client";

import type { LocationRef, LocationSearchResultDto } from "@smartprop/shared";
import { useCallback, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  SearchCombobox,
  type ComboboxItem,
  type ComboboxSearch,
} from "@/components/ui/search-combobox";
import { createNeighborhoodAction, searchLocationsAction } from "../actions/catalog.actions";
import { belongsToLocality, hasExactName, toComboboxItem } from "../lib/location";
import { failureText } from "../messages";

export interface LocationFieldsProps {
  initial: { locality: LocationRef | null; neighborhood: LocationRef | null };
  disabled?: boolean;
  localityError?: string | undefined;
  neighborhoodError?: string | undefined;
  onChange: (next: { localityId: string; neighborhoodId: string }) => void;
}

interface Suggestions {
  query: string;
  results: LocationSearchResultDto[];
}

const toItem = (ref: LocationRef | null): ComboboxItem | null =>
  ref === null ? null : { id: ref.id, label: ref.name };

/**
 * Localidad y barrio del catalogo global (D9). La localidad se busca; el barrio se busca dentro de la
 * localidad elegida. Si el barrio no existe se ofrece el parecido ("¿Quisiste decir...?") o crearlo: un
 * barrio nuevo se puede usar de inmediato y queda en revision del superadmin.
 */
export function LocationFields({
  initial,
  disabled,
  localityError,
  neighborhoodError,
  onChange,
}: LocationFieldsProps) {
  const [locality, setLocality] = useState<ComboboxItem | null>(toItem(initial.locality));
  const [neighborhood, setNeighborhood] = useState<ComboboxItem | null>(
    toItem(initial.neighborhood),
  );
  const [neighborhoodQuery, setNeighborhoodQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  // Ruta completa de cada localidad vista en la busqueda (sirve para reconocer sus barrios).
  const paths = useRef(new Map<string, string[]>());
  // Cambiar de localidad reinicia el campo de barrio.
  const [neighborhoodKey, setNeighborhoodKey] = useState(0);

  const emit = (nextLocality: ComboboxItem | null, nextNeighborhood: ComboboxItem | null) =>
    onChange({ localityId: nextLocality?.id ?? "", neighborhoodId: nextNeighborhood?.id ?? "" });

  const searchLocalities = useCallback(async (q: string): Promise<ComboboxSearch> => {
    const result = await searchLocationsAction({ q, kind: "locality", limit: 10 });
    if (!result.ok) {
      return { ok: false, message: failureText(result.kind, result.code, result.message) };
    }
    for (const found of result.data) paths.current.set(found.id, found.path);
    return { ok: true, items: result.data.map(toComboboxItem) };
  }, []);

  const searchNeighborhoods = useCallback(
    async (q: string): Promise<ComboboxSearch> => {
      if (locality === null) return { ok: true, items: [] };
      const result = await searchLocationsAction({ q, kind: "neighborhood", limit: 50 });
      if (!result.ok) {
        return { ok: false, message: failureText(result.kind, result.code, result.message) };
      }
      const here = result.data.filter((found) =>
        belongsToLocality(found, {
          name: locality.label,
          path: paths.current.get(locality.id) ?? null,
        }),
      );
      setSuggestions({ query: q, results: here });
      return { ok: true, items: here.map(toComboboxItem) };
    },
    [locality],
  );

  function pickLocality(item: ComboboxItem | null) {
    setLocality(item);
    setNeighborhood(null);
    setNeighborhoodQuery("");
    setSuggestions(null);
    setNotice(null);
    setNeighborhoodKey((key) => key + 1);
    emit(item, null);
  }

  function pickNeighborhood(item: ComboboxItem | null) {
    setNeighborhood(item);
    setNotice(null);
    emit(locality, item);
  }

  async function createNeighborhood(name: string) {
    if (locality === null) return;
    setCreating(true);
    setNotice(null);
    const result = await createNeighborhoodAction({ localityId: locality.id, name });
    setCreating(false);
    if (!result.ok) {
      setNotice({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      return;
    }
    const created = { id: result.data.neighborhood.id, label: result.data.neighborhood.name };
    setNeighborhood(created);
    setSuggestions(null);
    emit(locality, created);
    setNotice({
      tone: "info",
      text: `Creamos el barrio "${created.label}". Ya lo podés usar; queda en revisión de SmartProp.`,
    });
  }

  const query = neighborhoodQuery.trim();
  const showMissing =
    locality !== null &&
    neighborhood === null &&
    query.length >= 2 &&
    suggestions?.query === query &&
    !hasExactName(query, suggestions.results);
  const closest = showMissing ? suggestions?.results[0] : undefined;

  return (
    <div className="space-y-3">
      <SearchCombobox
        id="p-locality"
        label="Localidad"
        hint="Buscá por nombre. Catálogo global de localidades."
        placeholder="Por ejemplo, Crespo"
        disabled={disabled}
        error={localityError}
        value={locality}
        onSelect={pickLocality}
        search={searchLocalities}
        noResultsText="No encontramos esa localidad."
      />

      <SearchCombobox
        key={neighborhoodKey}
        id="p-neighborhood"
        label="Barrio (opcional)"
        hint={locality === null ? "Elegí primero la localidad." : undefined}
        placeholder="Por ejemplo, Las Acacias"
        disabled={disabled || locality === null}
        error={neighborhoodError}
        value={neighborhood}
        onSelect={pickNeighborhood}
        onQueryChange={setNeighborhoodQuery}
        search={searchNeighborhoods}
        noResultsText="No hay barrios con ese nombre en esta localidad."
      />

      {showMissing && locality ? (
        <Alert variant="warning" className="space-y-2">
          <p>
            No existe &quot;{query}&quot; en {locality.label}.
            {closest ? (
              <>
                {" "}
                ¿Quisiste decir <strong>{closest.name}</strong>?
              </>
            ) : null}
          </p>
          <div className="flex flex-wrap gap-2">
            {closest ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="text-foreground"
                onClick={() => pickNeighborhood({ id: closest.id, label: closest.name })}
              >
                Usar esa
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-foreground"
              disabled={creating}
              onClick={() => void createNeighborhood(query)}
            >
              {creating ? "Creando…" : "Crear nueva"}
            </Button>
          </div>
          <p className="text-xs">Si la creás, podés usarla ya; queda en revisión de SmartProp.</p>
        </Alert>
      ) : null}

      {notice ? (
        <Alert variant={notice.tone === "error" ? "error" : "info"}>{notice.text}</Alert>
      ) : null}
    </div>
  );
}
