import type {
  ImportFailureCode,
  ImportFormat,
  ImportStatus,
  ImportSummary,
} from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Importacion de gestion desde planilla (D47, I15, L20; modelo de TENANT). El archivo NO se guarda: quedan su formato, su tamano y su
 * SHA-256 (`UNIQUE (tenantId, fileSha256)` parcial sobre confirmada, en curso y completada: el mismo archivo no se importa dos veces).
 * Estados `validated → confirmed → running → completed | failed`, `cancelled` y `expired` (maquina por disparador; un estado terminal no
 * se modifica). `summary` lleva SOLO conteos por hoja; `failureCode` (O-72) solo en `failed`, sin datos personales. `finishedAt` marca el
 * fin (terminal) y es el origen de la retencion de `ImportRow`. El `OutboxJob` `management_import` lleva solo el id de esta fila.
 */
export class ImportJobModel extends Model<
  InferAttributes<ImportJobModel>,
  InferCreationAttributes<ImportJobModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare status: CreationOptional<ImportStatus>;
  declare fileFormat: ImportFormat;
  declare sizeBytes: number;
  declare fileSha256: string;
  declare rowsTotal: CreationOptional<number>;
  declare rowsError: CreationOptional<number>;
  declare skipInvalidRows: CreationOptional<boolean>;
  declare summary: ImportSummary;
  declare failureCode: CreationOptional<ImportFailureCode | null>;
  declare expiresAt: Date;
  declare createdBy: string;
  declare confirmedBy: CreationOptional<string | null>;
  declare confirmedAt: CreationOptional<Date | null>;
  declare finishedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ImportJobModel {
    return ImportJobModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "validated" },
        fileFormat: { type: DataTypes.TEXT, allowNull: false },
        sizeBytes: { type: DataTypes.INTEGER, allowNull: false },
        fileSha256: { type: DataTypes.TEXT, allowNull: false },
        rowsTotal: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        rowsError: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        skipInvalidRows: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        summary: { type: DataTypes.JSONB, allowNull: false },
        failureCode: { type: DataTypes.TEXT, allowNull: true },
        expiresAt: { type: DataTypes.DATE, allowNull: false },
        createdBy: { type: DataTypes.UUID, allowNull: false },
        confirmedBy: { type: DataTypes.UUID, allowNull: true },
        confirmedAt: { type: DataTypes.DATE, allowNull: true },
        finishedAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ImportJob",
        modelName: "ImportJob",
        freezeTableName: true,
      },
    );
  }
}
