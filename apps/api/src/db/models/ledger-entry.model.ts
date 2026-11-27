import type { LedgerDirection, ManagementCurrency } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { PartialInstanceError, withoutBulkSideEffects } from "./bulk-update.js";

/**
 * Movimiento de un asiento (D47; modelo de TENANT). APPEND-ONLY, igual que `LedgerTransaction`. `amount` es un entero positivo
 * en la unidad minima de `currency` (que es la de su cuenta); en JS es `bigint` (el `bigint` de Postgres llega como texto).
 * `occurredOn` lo completa un trigger desde el asiento: no se envia. Sin marcas de tiempo: la fecha de alta es la del asiento.
 */
export class LedgerEntryModel extends Model<
  InferAttributes<LedgerEntryModel>,
  InferCreationAttributes<LedgerEntryModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare transactionId: string;
  declare lineNo: number;
  declare accountId: string;
  declare direction: LedgerDirection;
  declare amount: bigint;
  declare currency: ManagementCurrency;
  /** Copia del dia del asiento, completada por el trigger de sellado. */
  declare occurredOn: CreationOptional<string>;

  static initModel(sequelize: Sequelize): typeof LedgerEntryModel {
    const model = LedgerEntryModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        transactionId: { type: DataTypes.UUID, allowNull: false },
        lineNo: { type: DataTypes.SMALLINT, allowNull: false },
        accountId: { type: DataTypes.UUID, allowNull: false },
        direction: { type: DataTypes.TEXT, allowNull: false },
        amount: {
          type: DataTypes.BIGINT,
          allowNull: false,
          get(): bigint {
            // Instancia parcial (`attributes` acotados) sin la columna cargada: leerla es un error, nunca un monto inventado.
            const raw = this.getDataValue("amount") as unknown as string | null | undefined;
            if (raw === null || raw === undefined) throw new PartialInstanceError("amount");
            return BigInt(raw);
          },
          set(value: bigint): void {
            this.setDataValue("amount", value.toString() as unknown as bigint);
          },
        },
        currency: { type: DataTypes.TEXT, allowNull: false },
        occurredOn: { type: DataTypes.DATEONLY, allowNull: true },
      },
      {
        sequelize,
        tableName: "LedgerEntry",
        modelName: "LedgerEntry",
        freezeTableName: true,
        timestamps: false,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
