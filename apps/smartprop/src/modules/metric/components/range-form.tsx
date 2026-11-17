import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { MESSAGES } from "../messages";
import { PERIOD_KEYS, type ParsedMetricsSearch } from "../lib/range";

/**
 * Selector de periodo de P6. Es un formulario GET: el rango viaja en la URL (se comparte, "atras" funciona y no hace
 * falta JavaScript). Un rango `desde`/`hasta` completo gana al periodo predefinido. La publicacion elegida para el
 * embudo se conserva como campo oculto.
 */
export function RangeForm({
  search,
  listingId,
}: {
  search: ParsedMetricsSearch;
  listingId: string;
}) {
  const t = MESSAGES.report;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.rangeFormLabel}
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-4"
    >
      {listingId ? <input type="hidden" name="publicacion" value={listingId} /> : null}
      <div className="min-w-0">
        <label htmlFor="m-periodo" className="mb-1 block text-xs font-medium">
          {t.periodLabel}
        </label>
        <Select id="m-periodo" name="periodo" defaultValue={search.period} className="w-44">
          {PERIOD_KEYS.map((key) => (
            <option key={key} value={key}>
              {t.presets[key]}
            </option>
          ))}
        </Select>
      </div>
      <div className="min-w-0">
        <label htmlFor="m-desde" className="mb-1 block text-xs font-medium">
          {t.fromLabel}
        </label>
        <Input id="m-desde" name="desde" type="date" defaultValue={search.custom?.from ?? ""} />
      </div>
      <div className="min-w-0">
        <label htmlFor="m-hasta" className="mb-1 block text-xs font-medium">
          {t.toLabel}
        </label>
        <Input id="m-hasta" name="hasta" type="date" defaultValue={search.custom?.to ?? ""} />
      </div>
      <Button type="submit">{t.apply}</Button>
    </form>
  );
}
