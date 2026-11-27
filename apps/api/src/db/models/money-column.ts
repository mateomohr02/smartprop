import { DataTypes, type ModelAttributeColumnOptions } from "sequelize";
import { PartialInstanceError } from "./bulk-update.js";

/**
 * Columna `bigint` de dinero o de un nivel de indice (unidad minima, nivel por un millon): el `bigint` de Postgres llega como texto y en
 * JS es `bigint`. Una instancia parcial (`attributes` acotados) no trae la columna: leerla es un error, nunca un monto inventado.
 * Con `allowNull`, el `null` de la base es un valor valido y distinto de «no cargada».
 */
export function moneyColumn(
  name: string,
  options: { allowNull?: boolean; defaultValue?: string } = {},
): ModelAttributeColumnOptions {
  const allowNull = options.allowNull ?? false;
  return {
    type: DataTypes.BIGINT,
    allowNull,
    ...(options.defaultValue === undefined ? {} : { defaultValue: options.defaultValue }),
    get(): bigint | null {
      const raw = this.getDataValue(name) as string | null | undefined;
      if (raw === undefined) throw new PartialInstanceError(name);
      if (raw === null) {
        if (allowNull) return null;
        throw new PartialInstanceError(name);
      }
      return BigInt(raw);
    },
    set(value: bigint | null): void {
      this.setDataValue(name, (value === null ? null : value.toString()) as never);
    },
  };
}
