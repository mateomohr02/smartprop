import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Conteos de gestion de un tenant (D47.5; modelo de TENANT): UNA fila por tenant (la PK es `tenantId`), SOLO conteos y la marca del ultimo
 * asiento (nunca nombres, montos ni ids de personas, contratos o asientos). La calcula a diario el job `management-stats` dentro del
 * contexto de cada tenant. Es lo UNICO de gestion que el superadmin lee (politica `superadmin_read`, SEC-19).
 */
export class ManagementStatsModel extends Model<
  InferAttributes<ManagementStatsModel>,
  InferCreationAttributes<ManagementStatsModel>
> {
  declare tenantId: string;
  declare peopleCount: CreationOptional<number>;
  declare managedPropertiesCount: CreationOptional<number>;
  declare activeContractsCount: CreationOptional<number>;
  declare documentsCount: CreationOptional<number>;
  declare ledgerTransactionsCount: CreationOptional<number>;
  declare lastLedgerActivityAt: CreationOptional<Date | null>;
  declare refreshedAt: Date;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ManagementStatsModel {
    return ManagementStatsModel.init(
      {
        tenantId: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        peopleCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        managedPropertiesCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        activeContractsCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        documentsCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        ledgerTransactionsCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        lastLedgerActivityAt: { type: DataTypes.DATE, allowNull: true },
        refreshedAt: { type: DataTypes.DATE, allowNull: false },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ManagementStats",
        modelName: "ManagementStats",
        freezeTableName: true,
      },
    );
  }
}
