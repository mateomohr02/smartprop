import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Ajustes de la gestion de un tenant (D47; modelo de TENANT): UNA fila por tenant (la PK es `tenantId`), creada al primer uso con
 * `INSERT ... ON CONFLICT DO NOTHING`. Escribe solo `owner`. `alertsLastRunOn` y `adjustmentsLastRunOn` (dia local del ultimo
 * recorrido de los jobs diarios) los escribe el job, no el cliente.
 */
export class ManagementSettingsModel extends Model<
  InferAttributes<ManagementSettingsModel>,
  InferCreationAttributes<ManagementSettingsModel>
> {
  declare tenantId: string;
  declare receiptPointOfSale: CreationOptional<number>;
  declare agentsCanCollect: CreationOptional<boolean>;
  declare unsettledOwnerAlertDays: CreationOptional<number>;
  declare contractEndAlertDays: CreationOptional<number>;
  declare adjustmentLeadDays: CreationOptional<number>;
  declare alertDigestEnabled: CreationOptional<boolean>;
  declare alertsLastRunOn: CreationOptional<string | null>;
  declare adjustmentsLastRunOn: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ManagementSettingsModel {
    return ManagementSettingsModel.init(
      {
        tenantId: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        receiptPointOfSale: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 1 },
        agentsCanCollect: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        unsettledOwnerAlertDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 40 },
        contractEndAlertDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 90 },
        adjustmentLeadDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 30 },
        alertDigestEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        alertsLastRunOn: { type: DataTypes.DATEONLY, allowNull: true },
        adjustmentsLastRunOn: { type: DataTypes.DATEONLY, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ManagementSettings",
        modelName: "ManagementSettings",
        freezeTableName: true,
      },
    );
  }
}
