import type { InstallmentReviewReason, InstallmentStatus } from "@smartprop/shared";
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
 * Cuota mensual de un contrato (D47, I5; modelo de TENANT). NACE en `draft` (trigger); `draft → issued`, `issued ⇄ partial ⇄ paid`,
 * `issued → void`. El estado deriva de lo cobrado (INV-10, `CHECK`). `totalAmount` es provisional en borrador (D48 O-37: puede ser
 * negativo y la cuota no se emite) y desde que se emite es la suma de sus lineas (>= 1). «Vencida» no es un estado: se deduce con
 * `Tenant.timezone`. Sin DELETE. Montos en la unidad minima de la moneda del contrato, como `bigint`.
 */
export class InstallmentModel extends Model<
  InferAttributes<InstallmentModel>,
  InferCreationAttributes<InstallmentModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare periodMonth: string;
  declare dueDate: string;
  declare status: CreationOptional<InstallmentStatus>;
  declare reviewReason: CreationOptional<InstallmentReviewReason | null>;
  declare totalAmount: CreationOptional<bigint>;
  declare paidAmount: CreationOptional<bigint>;
  declare interestFromDate: CreationOptional<string | null>;
  declare lateFeeUnpaid: CreationOptional<bigint>;
  declare issuedAt: CreationOptional<Date | null>;
  declare issueTransactionId: CreationOptional<string | null>;
  declare voidedAt: CreationOptional<Date | null>;
  declare voidTransactionId: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof InstallmentModel {
    const model = InstallmentModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        periodMonth: { type: DataTypes.DATEONLY, allowNull: false },
        dueDate: { type: DataTypes.DATEONLY, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "draft" },
        reviewReason: { type: DataTypes.TEXT, allowNull: true },
        totalAmount: moneyColumn("totalAmount", { defaultValue: "0" }),
        paidAmount: moneyColumn("paidAmount", { defaultValue: "0" }),
        interestFromDate: { type: DataTypes.DATEONLY, allowNull: true },
        lateFeeUnpaid: moneyColumn("lateFeeUnpaid", { defaultValue: "0" }),
        issuedAt: { type: DataTypes.DATE, allowNull: true },
        issueTransactionId: { type: DataTypes.UUID, allowNull: true },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        voidTransactionId: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "Installment",
        modelName: "Installment",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
