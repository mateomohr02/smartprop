import type {
  DocumentKind,
  DocumentMimeType,
  DocumentOwnerType,
  DocumentStatus,
} from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { PartialInstanceError, withoutBulkSideEffects } from "./bulk-update.js";

/**
 * Metadatos de un documento privado en R2 (D47, I13; modelo de TENANT). Sin DELETE (borrado logico: `status = 'deleted'`).
 * `ownerType`/`ownerId` es polimorfico: sin FK; el servicio verifica bajo RLS que el objeto es del tenant. `storageKey` es siempre
 * `tenants/<tenantId>/documents/<id>` (CHECK). `fileName` puede llevar datos personales: nunca a logs. `sha256` es nulo solo
 * mientras el documento esta `pending`. `sizeBytes` llega como texto (bigint) y en JS es `number` (maximo 10 MB).
 */
export class DocumentModel extends Model<
  InferAttributes<DocumentModel>,
  InferCreationAttributes<DocumentModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare kind: DocumentKind;
  declare ownerType: DocumentOwnerType;
  declare ownerId: string;
  declare fileName: string;
  declare mimeType: DocumentMimeType;
  declare sizeBytes: number;
  declare storageKey: string;
  declare sha256: CreationOptional<string | null>;
  declare status: CreationOptional<DocumentStatus>;
  declare uploadedBy: string;
  declare deletedAt: CreationOptional<Date | null>;
  /** Cuando el barrido borro el objeto de R2; solo pasa de nulo a un valor y solo con `status = 'deleted'`. */
  declare purgedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof DocumentModel {
    const model = DocumentModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        ownerType: { type: DataTypes.TEXT, allowNull: false },
        ownerId: { type: DataTypes.UUID, allowNull: false },
        fileName: { type: DataTypes.TEXT, allowNull: false },
        mimeType: { type: DataTypes.TEXT, allowNull: false },
        sizeBytes: {
          type: DataTypes.BIGINT,
          allowNull: false,
          get(): number {
            // Instancia parcial (`attributes` acotados): sin la columna cargada no hay tamaño; leerla es un error.
            const raw = this.getDataValue("sizeBytes") as unknown as
              string | number | null | undefined;
            if (raw === null || raw === undefined) throw new PartialInstanceError("sizeBytes");
            return Number(raw);
          },
        },
        storageKey: { type: DataTypes.TEXT, allowNull: false },
        sha256: { type: DataTypes.TEXT, allowNull: true },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "pending" },
        uploadedBy: { type: DataTypes.UUID, allowNull: false },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
        purgedAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      { sequelize, tableName: "Document", modelName: "Document", freezeTableName: true },
    );
    return withoutBulkSideEffects(model);
  }
}
