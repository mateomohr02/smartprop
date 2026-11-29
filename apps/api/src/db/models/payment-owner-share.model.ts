import type { OwnerShareKind } from "@smartprop/shared";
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
 * Lo que le corresponde a un propietario de un cobro (D47, I7; modelo de TENANT) y la unidad que luego entra a una liquidacion.
 * `collection` lleva importes >= 0 y `reversal` (L22-07), <= 0, todos `bigint` en la unidad minima. Neto = `grossAmount + lateFeeAmount
 * - feeAmount` (se calcula al leer, no se guarda). Solo cambian `settlementId` (sin FK hasta la 067) y `voidedAt` (una vez; trigger).
 * Una parte por propietario, cobro y tipo. Sin DELETE.
 */
export class PaymentOwnerShareModel extends Model<
  InferAttributes<PaymentOwnerShareModel>,
  InferCreationAttributes<PaymentOwnerShareModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare paymentId: string;
  declare ownerPersonId: string;
  declare kind: OwnerShareKind;
  declare grossAmount: bigint;
  declare lateFeeAmount: bigint;
  declare feeAmount: bigint;
  declare settlementId: CreationOptional<string | null>;
  declare voidedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof PaymentOwnerShareModel {
    const model = PaymentOwnerShareModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        paymentId: { type: DataTypes.UUID, allowNull: false },
        ownerPersonId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        grossAmount: moneyColumn("grossAmount"),
        lateFeeAmount: moneyColumn("lateFeeAmount"),
        feeAmount: moneyColumn("feeAmount"),
        settlementId: { type: DataTypes.UUID, allowNull: true },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "PaymentOwnerShare",
        modelName: "PaymentOwnerShare",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
