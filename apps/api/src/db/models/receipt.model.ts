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
 * Recibo de un cobro (D47, I7; modelo de TENANT). Uno por cobro. `pointOfSale` sale de `ManagementSettings` y `number` de
 * `ManagementSequence('receipt')` en la misma transaccion del cobro, SIN SALTOS (disparador diferido). Un recibo emitido solo cambia
 * `voidedAt` (cuando se revierte el cobro) y `documentId` (el PDF, una vez) y NUNCA se borra: el numero de uno anulado no se
 * reutiliza. El PDF dice «Comprobante interno no valido como factura».
 */
export class ReceiptModel extends Model<
  InferAttributes<ReceiptModel>,
  InferCreationAttributes<ReceiptModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare paymentId: string;
  declare pointOfSale: number;
  declare number: number;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare issuedOn: string;
  declare voidedAt: CreationOptional<Date | null>;
  declare documentId: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ReceiptModel {
    const model = ReceiptModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        paymentId: { type: DataTypes.UUID, allowNull: false },
        pointOfSale: { type: DataTypes.SMALLINT, allowNull: false },
        number: { type: DataTypes.INTEGER, allowNull: false },
        issuedOn: { type: DataTypes.DATEONLY, allowNull: false },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        documentId: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "Receipt",
        modelName: "Receipt",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
