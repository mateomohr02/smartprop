import type { AlertSeverity, AlertStatus, AlertType } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Alerta de gestion (D47, I12; modelo de TENANT). `dedupeKey` es unica por tenant (`UNIQUE (tenantId, dedupeKey)`): el job hace UPSERT y
 * corre cualquier cantidad de veces sin duplicar. `data` lleva SOLO numeros, fechas y codigos cerrados de su tipo (un CHECK exige las
 * claves exactas; el schema de `packages/shared` valida los valores): nunca un nombre ni otro dato personal (SEC-30, INV-14). Una alerta
 * descartada reaparece solo si la severidad sube (trigger). Los textos que ve la persona se arman al leer.
 */
export class AlertModel extends Model<
  InferAttributes<AlertModel>,
  InferCreationAttributes<AlertModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare type: AlertType;
  declare severity: AlertSeverity;
  declare status: CreationOptional<AlertStatus>;
  declare contractId: CreationOptional<string | null>;
  declare personId: CreationOptional<string | null>;
  declare installmentId: CreationOptional<string | null>;
  declare dedupeKey: string;
  declare data: Record<string, unknown>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof AlertModel {
    return AlertModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        type: { type: DataTypes.TEXT, allowNull: false },
        severity: { type: DataTypes.TEXT, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "open" },
        contractId: { type: DataTypes.UUID, allowNull: true },
        personId: { type: DataTypes.UUID, allowNull: true },
        installmentId: { type: DataTypes.UUID, allowNull: true },
        dedupeKey: { type: DataTypes.TEXT, allowNull: false },
        data: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "Alert",
        modelName: "Alert",
        freezeTableName: true,
      },
    );
  }
}
