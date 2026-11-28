import type { IndexSeries, IndexValueSource } from "@smartprop/shared";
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
 * Valor de un indice de ajuste (D47.4, I6; modelo GLOBAL: sin `tenantId`, el guard del ORM no aplica). Datos publicos del BCRA (ICL,
 * valor diario) y el INDEC (IPC, nivel del dia 1 del mes). Se guarda el NIVEL a 6 decimales (`valueE6`, `bigint`), no la variacion: la
 * razon de dos niveles es el encadenamiento. Todos los roles lo leen (un tenant lo necesita para calcular su ajuste); lo escriben solo
 * el job `system` (`source = 'provider'`) y el superadmin (`source = 'manual'`, con `loadedBy`); sin DELETE (receta RLS `index`, SEC-33).
 */
export class IndexValueModel extends Model<
  InferAttributes<IndexValueModel>,
  InferCreationAttributes<IndexValueModel>
> {
  declare id: CreationOptional<string>;
  declare series: IndexSeries;
  declare valueDate: string;
  declare valueE6: bigint;
  declare source: IndexValueSource;
  declare loadedBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof IndexValueModel {
    const model = IndexValueModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        series: { type: DataTypes.TEXT, allowNull: false },
        valueDate: { type: DataTypes.DATEONLY, allowNull: false },
        valueE6: moneyColumn("valueE6"),
        source: { type: DataTypes.TEXT, allowNull: false },
        loadedBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "IndexValue",
        modelName: "IndexValue",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
