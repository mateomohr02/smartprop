import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { withoutBulkSideEffects } from "./bulk-update.js";

/**
 * Intento de pago de una liquidacion (D47, GM5-13, O-67; modelo de TENANT): una fila por intento con la `Idempotency-Key` del pedido y
 * el hash de su cuerpo (como `Expense` y `CashTransfer`). APPEND-ONLY para cualquier rol (trigger; `app` solo tiene `SELECT` e `INSERT`):
 * la clave de un intento ya revertido se recuerda, para que un reintento tardio no pague dos veces. Sin datos personales.
 */
export class SettlementPayAttemptModel extends Model<
  InferAttributes<SettlementPayAttemptModel>,
  InferCreationAttributes<SettlementPayAttemptModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare settlementId: string;
  declare attempt: number;
  declare idempotencyKey: string;
  declare requestHash: string;
  declare createdBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof SettlementPayAttemptModel {
    const model = SettlementPayAttemptModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        settlementId: { type: DataTypes.UUID, allowNull: false },
        attempt: { type: DataTypes.SMALLINT, allowNull: false },
        idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
        requestHash: { type: DataTypes.TEXT, allowNull: false },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "SettlementPayAttempt",
        modelName: "SettlementPayAttempt",
        freezeTableName: true,
        updatedAt: false,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
