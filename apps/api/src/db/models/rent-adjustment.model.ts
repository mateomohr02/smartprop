import type { AdjustmentSkipReason, AdjustmentSource, AdjustmentStatus } from "@smartprop/shared";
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
 * Ajuste de alquiler de un contrato (D47, I6; modelo de TENANT). `pending_index → proposed → applied | skipped`, `applied → reverted`
 * (trigger); uno por contrato y periodo. `newAmount` es nulo mientras `pending_index` (no se inventa un monto). Los cuatro campos de la
 * ventana (`startIndex*`, `endIndex*`) son COPIA de los valores usados: el ajuste conserva su historia aunque se corrija el indice
 * despues. Montos y niveles son `bigint`; las fechas de negocio, `YYYY-MM-DD`. Sin datos personales.
 */
export class RentAdjustmentModel extends Model<
  InferAttributes<RentAdjustmentModel>,
  InferCreationAttributes<RentAdjustmentModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare effectivePeriod: string;
  declare status: AdjustmentStatus;
  declare source: CreationOptional<AdjustmentSource>;
  declare previousAmount: bigint;
  declare newAmount: CreationOptional<bigint | null>;
  declare startIndexDate: string;
  declare startIndexE6: CreationOptional<bigint | null>;
  declare endIndexDate: string;
  declare endIndexE6: CreationOptional<bigint | null>;
  declare skipReason: CreationOptional<AdjustmentSkipReason | null>;
  declare note: CreationOptional<string | null>;
  declare noticeSentAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof RentAdjustmentModel {
    const model = RentAdjustmentModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        effectivePeriod: { type: DataTypes.DATEONLY, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false },
        source: { type: DataTypes.TEXT, allowNull: false, defaultValue: "index" },
        previousAmount: moneyColumn("previousAmount"),
        newAmount: moneyColumn("newAmount", { allowNull: true }),
        startIndexDate: { type: DataTypes.DATEONLY, allowNull: false },
        startIndexE6: moneyColumn("startIndexE6", { allowNull: true }),
        endIndexDate: { type: DataTypes.DATEONLY, allowNull: false },
        endIndexE6: moneyColumn("endIndexE6", { allowNull: true }),
        skipReason: { type: DataTypes.TEXT, allowNull: true },
        note: { type: DataTypes.TEXT, allowNull: true },
        noticeSentAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "RentAdjustment",
        modelName: "RentAdjustment",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
