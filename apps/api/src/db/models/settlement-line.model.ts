import type { SettlementLineKind, SettlementLineReferenceType } from "@smartprop/shared";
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
 * Linea de una liquidacion (D47, I9; modelo de TENANT): una FOTO con el importe CON SIGNO (`bigint`, tal como suma al neto; nunca cero).
 * En `draft` se regenera completa (`app` tiene `SELECT`, `INSERT` y `DELETE`); desde que la liquidacion se emite es APPEND-ONLY (INV-02,
 * SEC-22): un trigger lanza ante un UPDATE, y ante un INSERT o un DELETE con la liquidacion fuera de `draft`, para cualquier rol. Sin
 * `updatedAt`. `referenceId` es polimorfico (`referenceType`): la parte de cobro, la parte de gasto o la liquidacion anterior de un
 * arrastre; el trigger verifica propietario, moneda e importe. Sin nombres ni textos: el PDF los resuelve al renderizar.
 */
export class SettlementLineModel extends Model<
  InferAttributes<SettlementLineModel>,
  InferCreationAttributes<SettlementLineModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare settlementId: string;
  declare position: number;
  declare kind: SettlementLineKind;
  declare referenceType: SettlementLineReferenceType;
  declare referenceId: string;
  declare contractId: CreationOptional<string | null>;
  declare propertyId: CreationOptional<string | null>;
  /** Dia 1 del mes (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare periodMonth: CreationOptional<string | null>;
  declare amount: bigint;
  declare createdAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof SettlementLineModel {
    const model = SettlementLineModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        settlementId: { type: DataTypes.UUID, allowNull: false },
        position: { type: DataTypes.INTEGER, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        referenceType: { type: DataTypes.TEXT, allowNull: false },
        referenceId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: true },
        propertyId: { type: DataTypes.UUID, allowNull: true },
        periodMonth: { type: DataTypes.DATEONLY, allowNull: true },
        amount: moneyColumn("amount"),
        createdAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "SettlementLine",
        modelName: "SettlementLine",
        freezeTableName: true,
        updatedAt: false,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
