import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { CASH_BOX_PATH, CASH_COVERAGE_PATH, CASH_TRANSFERS_PATH } from "../lib/paths";
import { CASH_TABS } from "../transfer-messages";

export type CashSection = "boxes" | "transfers" | "coverage";

/** Navegacion entre las secciones de G10 (cajas, traspasos y cobertura): enlaces, sin JavaScript. */
export function CashTabs({ current }: { current: CashSection }) {
  return (
    <FilterChips
      label={CASH_TABS.label}
      chips={[
        { label: CASH_TABS.boxes, href: CASH_BOX_PATH, active: current === "boxes" },
        { label: CASH_TABS.transfers, href: CASH_TRANSFERS_PATH, active: current === "transfers" },
        { label: CASH_TABS.coverage, href: CASH_COVERAGE_PATH, active: current === "coverage" },
      ]}
    />
  );
}
