import type { CashTransferKind, CashTransferStatus, ReversalReasonCode } from "@smartprop/shared";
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
 * Traspaso entre cajas (D47, I10, L18-22..24; modelo de TENANT): `deposit`, `between_accounts` o `own_funds_withdrawal` (asiento E).
 * `amount` y `feesRecognizedAmount` son `bigint` en la unidad minima (los honorarios son parte del monto y solo existen en el retiro de
 * fondos propios). Nace `posted` y solo pasa a `reversed` con sus campos de reversa (trigger); lo demas es inmutable. `idempotencyKey`
 * (unica por tenant) y `requestHash` detectan el reintento. La nota de la reversa vive aca, nunca en el libro ni en `AuditLog`. Sin DELETE
 * ni datos personales.
 */
export class CashTransferModel extends Model<
  InferAttributes<CashTransferModel>,
  InferCreationAttributes<CashTransferModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare kind: CashTransferKind;
  declare fromCashAccountId: string;
  declare toCashAccountId: string;
  declare amount: bigint;
  declare feesRecognizedAmount: CreationOptional<bigint>;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare occurredOn: string;
  declare reference: CreationOptional<string | null>;
  declare idempotencyKey: string;
  declare requestHash: string;
  declare transactionId: string;
  declare status: CreationOptional<CashTransferStatus>;
  declare reversalTransactionId: CreationOptional<string | null>;
  declare reversedAt: CreationOptional<Date | null>;
  declare reversalReasonCode: CreationOptional<ReversalReasonCode | null>;
  declare reversalNote: CreationOptional<string | null>;
  declare createdBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof CashTransferModel {
    const model = CashTransferModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        fromCashAccountId: { type: DataTypes.UUID, allowNull: false },
        toCashAccountId: { type: DataTypes.UUID, allowNull: false },
        amount: moneyColumn("amount"),
        feesRecognizedAmount: moneyColumn("feesRecognizedAmount", { defaultValue: "0" }),
        occurredOn: { type: DataTypes.DATEONLY, allowNull: false },
        reference: { type: DataTypes.TEXT, allowNull: true },
        idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
        requestHash: { type: DataTypes.TEXT, allowNull: false },
        transactionId: { type: DataTypes.UUID, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "posted" },
        reversalTransactionId: { type: DataTypes.UUID, allowNull: true },
        reversedAt: { type: DataTypes.DATE, allowNull: true },
        reversalReasonCode: { type: DataTypes.TEXT, allowNull: true },
        reversalNote: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "CashTransfer",
        modelName: "CashTransfer",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
