import {
  SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES,
  groupSettlementLinesByProperty,
  type SettlementExcludableReferenceType,
  type SettlementExcludedItemDto,
  type SettlementLineDto,
} from "@smartprop/shared";

/** Un ítem que se puede dejar para la próxima liquidación: una parte de un cobro o de un gasto (varias líneas). */
export interface SettlementItem {
  key: string;
  referenceType: SettlementExcludableReferenceType;
  referenceId: string;
  label: string;
  /** Lo que suma al neto (con signo), sumadas todas sus líneas. */
  amount: number;
  /** Solo en los ítems dejados para después (el borrador no guarda la fecha de los incluidos). */
  occurredOn?: string;
}

export function itemKey(referenceType: string, referenceId: string): string {
  return `${referenceType}:${referenceId}`;
}

function isExcludable(referenceType: string): referenceType is SettlementExcludableReferenceType {
  return (SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES as readonly string[]).includes(referenceType);
}

/**
 * Agrupa las líneas del borrador por su origen: un cobro genera una línea de cobro, una de punitorios y una de honorarios
 * del mismo `PaymentOwnerShare`, y se incluyen o excluyen juntas. El arrastre no es excluible y no forma ítem.
 */
export function itemsOfLines(lines: readonly SettlementLineDto[]): SettlementItem[] {
  const items = new Map<string, SettlementItem>();
  for (const line of [...lines].sort((a, b) => a.position - b.position)) {
    if (!isExcludable(line.referenceType)) continue;
    const key = itemKey(line.referenceType, line.referenceId);
    const existing = items.get(key);
    if (existing) {
      existing.amount += line.amount;
    } else {
      items.set(key, {
        key,
        referenceType: line.referenceType,
        referenceId: line.referenceId,
        label: line.label,
        amount: line.amount,
      });
    }
  }
  return [...items.values()];
}

export interface ExcludedRow {
  key: string;
  referenceType: SettlementExcludableReferenceType;
  referenceId: string;
  label: string;
  amount: number;
  occurredOn: string;
}

export function excludedRows(items: readonly SettlementExcludedItemDto[]): ExcludedRow[] {
  return items.map((item) => ({
    key: itemKey(item.referenceType, item.referenceId),
    referenceType: item.referenceType,
    referenceId: item.referenceId,
    label: item.label,
    amount: item.amount,
    occurredOn: item.occurredOn,
  }));
}

/** Cuerpo de `PUT /exclusions`: el conjunto completo de ítems que se dejan para después. */
export function exclusionsBody(
  selected: ReadonlySet<string>,
  known: readonly { key: string; referenceType: string; referenceId: string }[],
): { excluded: { referenceType: string; referenceId: string }[] } {
  return {
    excluded: known
      .filter((item) => selected.has(item.key))
      .map((item) => ({ referenceType: item.referenceType, referenceId: item.referenceId })),
  };
}

export interface PropertyGroup {
  propertyId: string | null;
  address: string | null;
  lines: SettlementLineDto[];
  subtotal: bigint;
}

/** Líneas agrupadas por inmueble, como en el PDF; el arrastre (sin inmueble) va al final. */
export function groupLines(lines: readonly SettlementLineDto[]): PropertyGroup[] {
  const addresses = new Map<string, string>();
  for (const line of lines)
    if (line.property) addresses.set(line.property.id, line.property.address);
  const grouped = groupSettlementLinesByProperty(
    lines.map((line) => ({
      propertyId: line.property?.id ?? null,
      amount: BigInt(line.amount),
      position: line.position,
      line,
    })),
  );
  return grouped.map((group) => ({
    propertyId: group.propertyId,
    address: group.propertyId === null ? null : (addresses.get(group.propertyId) ?? null),
    lines: group.lines.map((entry) => entry.line),
    subtotal: group.subtotal,
  }));
}

/** Cantidad de diferencias entre dos conjuntos de claves. */
export function changesBetween(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const key of a) if (!b.has(key)) count += 1;
  for (const key of b) if (!a.has(key)) count += 1;
  return count;
}
