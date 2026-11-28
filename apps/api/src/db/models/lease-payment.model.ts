import type { LeasePaymentStatus, PaymentMethod, ReversalReasonCode } from "@smartprop/shared";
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
 * Cobro de un alquiler (D47, I7; modelo de TENANT). Montos en la unidad minima de la moneda del contrato, como `bigint`
 * (`amount = principalAmount + lateFeeAmount`; Σ de sus imputaciones, INV-11). Nace `posted` y solo pasa a `reversed` con sus campos de
 * reversa (trigger); lo demas es inmutable. `idempotencyKey` es unica por tenant y `requestHash` (SHA-256 del cuerpo canonico) detecta
 * el reintento con otro cuerpo. `reversalNote` vive aca, nunca en el libro ni en `AuditLog`. Sin DELETE ni datos personales.
 */
export class LeasePaymentModel extends Model<
  InferAttributes<LeasePaymentModel>,
  InferCreationAttributes<LeasePaymentModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare cashAccountId: string;
  declare amount: bigint;
  declare principalAmount: bigint;
  declare lateFeeAmount: bigint;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare receivedOn: string;
  declare method: PaymentMethod;
  declare reference: CreationOptional<string | null>;
  declare idempotencyKey: string;
  declare requestHash: string;
  declare status: CreationOptional<LeasePaymentStatus>;
  declare transactionId: string;
  declare reversalTransactionId: CreationOptional<string | null>;
  declare reversedAt: CreationOptional<Date | null>;
  declare reversalReasonCode: CreationOptional<ReversalReasonCode | null>;
  declare reversalNote: CreationOptional<string | null>;
  declare createdBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LeasePaymentModel {
    const model = LeasePaymentModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        cashAccountId: { type: DataTypes.UUID, allowNull: false },
        amount: moneyColumn("amount"),
        principalAmount: moneyColumn("principalAmount"),
        lateFeeAmount: moneyColumn("lateFeeAmount"),
        receivedOn: { type: DataTypes.DATEONLY, allowNull: false },
        method: { type: DataTypes.TEXT, allowNull: false },
        reference: { type: DataTypes.TEXT, allowNull: true },
        idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
        requestHash: { type: DataTypes.TEXT, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "posted" },
        transactionId: { type: DataTypes.UUID, allowNull: false },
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
        tableName: "LeasePayment",
        modelName: "LeasePayment",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
