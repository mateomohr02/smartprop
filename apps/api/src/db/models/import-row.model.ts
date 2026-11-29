import type {
  ImportCreatedEntityType,
  ImportRowErrorCode,
  ImportRowStatus,
  ImportSheet,
} from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/** Un error de una fila: el campo y el codigo, nunca el valor que fallo (SEC-30). */
export interface ImportRowErrorEntry {
  field: string;
  code: ImportRowErrorCode;
}

/**
 * Fila de una importacion (D47, L20; modelo de TENANT). `data` lleva DATOS PERSONALES de la planilla: solo la lee el worker, nunca sale
 * por un DTO; no se reescribe y se VACIA (queda `null`) al cancelar o vencer la importacion y a los 7 dias de terminarla; la fila se borra
 * a los 30 (job de barrido, bajo RLS). `errors` guarda `[{field, code}]` y nada mas (un CHECK lo exige). `createdEntityType` y
 * `createdEntityId` los registra el worker al aplicar la fila (sin FK: la entidad depende de la hoja).
 */
export class ImportRowModel extends Model<
  InferAttributes<ImportRowModel>,
  InferCreationAttributes<ImportRowModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare jobId: string;
  declare sheet: ImportSheet;
  declare rowNo: number;
  declare status: ImportRowStatus;
  declare data: CreationOptional<Record<string, unknown> | null>;
  declare errors: CreationOptional<ImportRowErrorEntry[]>;
  declare createdEntityType: CreationOptional<ImportCreatedEntityType | null>;
  declare createdEntityId: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ImportRowModel {
    return ImportRowModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        jobId: { type: DataTypes.UUID, allowNull: false },
        sheet: { type: DataTypes.TEXT, allowNull: false },
        rowNo: { type: DataTypes.INTEGER, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false },
        data: { type: DataTypes.JSONB, allowNull: true },
        errors: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        createdEntityType: { type: DataTypes.TEXT, allowNull: true },
        createdEntityId: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ImportRow",
        modelName: "ImportRow",
        freezeTableName: true,
      },
    );
  }
}
