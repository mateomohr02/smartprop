import type { ManagementSequenceName } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Numeracion de la gestion (D47; modelo de TENANT): recibos, liquidaciones y contratos. PK `(tenantId, name)`. Se incrementa con
 * `INSERT ... ON CONFLICT (tenantId, name) DO UPDATE SET "lastValue" = "lastValue" + 1 RETURNING` DENTRO de la transaccion que usa
 * el numero: si se revierte, el numero no se consume (sin saltos). Sin DELETE.
 */
export class ManagementSequenceModel extends Model<
  InferAttributes<ManagementSequenceModel>,
  InferCreationAttributes<ManagementSequenceModel>
> {
  declare tenantId: string;
  declare name: ManagementSequenceName;
  declare lastValue: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ManagementSequenceModel {
    return ManagementSequenceModel.init(
      {
        tenantId: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        name: { type: DataTypes.TEXT, allowNull: false, primaryKey: true },
        lastValue: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ManagementSequence",
        modelName: "ManagementSequence",
        freezeTableName: true,
      },
    );
  }
}
