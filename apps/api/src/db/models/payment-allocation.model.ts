import type { PaymentAllocationKind } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { withoutBulkSideEffects } from "./bulk-update.js";
import { moneyColumn } from "./money-column.js";

/**
 * Imputacion de un cobro a la linea de una cuota o a sus punitorios (D47, I7; modelo de TENANT). APPEND-ONLY (INV-02, SEC-22): el rol
 * `app` solo tiene `SELECT` e `INSERT` y un trigger lanza ante cualquier `UPDATE`, `DELETE` o `TRUNCATE`. Sin `updatedAt`. `kind =
 * late_fee` va sin linea (`installmentLineId` nulo); `amount` es un entero positivo en la unidad minima (`bigint`). Σ de las imputaciones
 * de un cobro = su monto (INV-11, disparador diferido).
 */
export class PaymentAllocationModel extends Model<
  InferAttributes<PaymentAllocationModel>,
  InferCreationAttributes<PaymentAllocationModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare paymentId: string;
  declare installmentId: string;
  declare installmentLineId: CreationOptional<string | null>;
  declare kind: PaymentAllocationKind;
  declare amount: bigint;
  declare createdAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof PaymentAllocationModel {
    const model = PaymentAllocationModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        paymentId: { type: DataTypes.UUID, allowNull: false },
        installmentId: { type: DataTypes.UUID, allowNull: false },
        installmentLineId: { type: DataTypes.UUID, allowNull: true },
        kind: { type: DataTypes.TEXT, allowNull: false },
        amount: moneyColumn("amount"),
        createdAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "PaymentAllocation",
        modelName: "PaymentAllocation",
        freezeTableName: true,
        updatedAt: false,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
