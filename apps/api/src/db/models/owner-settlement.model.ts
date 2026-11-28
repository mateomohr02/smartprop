import type {
  ManagementCurrency,
  SettlementExcludableReferenceType,
  SettlementStatus,
} from "@smartprop/shared";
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

/** Un item que el usuario saco del borrador (solo ids: nada personal). */
export interface SettlementExcludedRef {
  referenceType: SettlementExcludableReferenceType;
  referenceId: string;
}

/**
 * Liquidacion a un propietario (D47, I9, L18; modelo de TENANT): una por propietario y moneda, con un solo `draft` por propietario y
 * moneda. Los totales son `bigint` en la unidad minima y salen de sus `SettlementLine` (trigger diferido); `netAmount = gross + lateFee -
 * fee - expense + carryover` y puede ser negativo (se cierra sin transferencia y se arrastra). Maquina de estados por trigger: `draft ->
 * issued -> paid`, `void` desde `draft` o `issued`, `paid -> issued` solo por la reversa del pago; una `void` es inmutable. `number` sale de
 * `ManagementSequence('settlement')` al emitir, sin saltos. `payAttempt` cuenta los pagos (revertidos incluidos) para la clave del asiento D
 * (O-57). `excludedItems` guarda solo ids de partes dejadas para la proxima. Sin DELETE ni datos personales.
 */
export class OwnerSettlementModel extends Model<
  InferAttributes<OwnerSettlementModel>,
  InferCreationAttributes<OwnerSettlementModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare ownerPersonId: string;
  declare currency: ManagementCurrency;
  declare status: CreationOptional<SettlementStatus>;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare cutoffDate: string;
  declare number: CreationOptional<number | null>;
  declare excludedItems: CreationOptional<SettlementExcludedRef[]>;
  declare grossAmount: CreationOptional<bigint>;
  declare lateFeeAmount: CreationOptional<bigint>;
  declare feeAmount: CreationOptional<bigint>;
  declare expenseAmount: CreationOptional<bigint>;
  declare carryoverAmount: CreationOptional<bigint>;
  declare netAmount: CreationOptional<bigint>;
  declare carriedIntoSettlementId: CreationOptional<string | null>;
  declare emailedAt: CreationOptional<Date | null>;
  declare issuedOn: CreationOptional<string | null>;
  declare issuedBy: CreationOptional<string | null>;
  declare paidOn: CreationOptional<string | null>;
  declare paidBy: CreationOptional<string | null>;
  declare paidCashAccountId: CreationOptional<string | null>;
  declare paymentReference: CreationOptional<string | null>;
  declare payTransactionId: CreationOptional<string | null>;
  declare payAttempt: CreationOptional<number>;
  declare documentId: CreationOptional<string | null>;
  declare voidedAt: CreationOptional<Date | null>;
  declare createdBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof OwnerSettlementModel {
    const model = OwnerSettlementModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        ownerPersonId: { type: DataTypes.UUID, allowNull: false },
        currency: { type: DataTypes.TEXT, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "draft" },
        cutoffDate: { type: DataTypes.DATEONLY, allowNull: false },
        number: { type: DataTypes.INTEGER, allowNull: true },
        excludedItems: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        grossAmount: moneyColumn("grossAmount", { defaultValue: "0" }),
        lateFeeAmount: moneyColumn("lateFeeAmount", { defaultValue: "0" }),
        feeAmount: moneyColumn("feeAmount", { defaultValue: "0" }),
        expenseAmount: moneyColumn("expenseAmount", { defaultValue: "0" }),
        carryoverAmount: moneyColumn("carryoverAmount", { defaultValue: "0" }),
        netAmount: moneyColumn("netAmount", { defaultValue: "0" }),
        carriedIntoSettlementId: { type: DataTypes.UUID, allowNull: true },
        emailedAt: { type: DataTypes.DATE, allowNull: true },
        issuedOn: { type: DataTypes.DATEONLY, allowNull: true },
        issuedBy: { type: DataTypes.UUID, allowNull: true },
        paidOn: { type: DataTypes.DATEONLY, allowNull: true },
        paidBy: { type: DataTypes.UUID, allowNull: true },
        paidCashAccountId: { type: DataTypes.UUID, allowNull: true },
        paymentReference: { type: DataTypes.TEXT, allowNull: true },
        payTransactionId: { type: DataTypes.UUID, allowNull: true },
        payAttempt: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
        documentId: { type: DataTypes.UUID, allowNull: true },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "OwnerSettlement",
        modelName: "OwnerSettlement",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
