import type { PersonDocumentType, PersonKind, PersonRole } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Persona de la gestion inmobiliaria (D47, I2; modelo de TENANT; DATO PERSONAL). Propietario, inquilino, garante o proveedor;
 * independiente de `Contact` (`contactId` solo informa de donde vino). `nameNorm` es una columna generada de solo lectura (busqueda):
 * no esta en el modelo. Sin DELETE: se archiva o se anonimiza (`anonymizedAt`). `cbu` es un dato financiero: nunca a logs,
 * `AuditLog` ni outbox, y solo `owner` y `admin` lo leen (lo decide el servicio, no el modelo).
 */
export class PersonModel extends Model<
  InferAttributes<PersonModel>,
  InferCreationAttributes<PersonModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare kind: PersonKind;
  declare name: string;
  declare documentType: CreationOptional<PersonDocumentType | null>;
  /** Normalizado: solo digitos en DNI, CUIT y CUIL; mayusculas sin espacios en el resto. Con `documentType`, ambos o ninguno. */
  declare documentNumber: CreationOptional<string | null>;
  declare emailNorm: CreationOptional<string | null>;
  declare phoneE164: CreationOptional<string | null>;
  declare address: CreationOptional<string | null>;
  declare cbu: CreationOptional<string | null>;
  declare cbuAlias: CreationOptional<string | null>;
  declare roles: PersonRole[];
  declare contactId: CreationOptional<string | null>;
  declare archivedAt: CreationOptional<Date | null>;
  declare anonymizedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof PersonModel {
    return PersonModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        name: { type: DataTypes.TEXT, allowNull: false },
        documentType: { type: DataTypes.TEXT, allowNull: true },
        documentNumber: { type: DataTypes.TEXT, allowNull: true },
        emailNorm: { type: DataTypes.TEXT, allowNull: true },
        phoneE164: { type: DataTypes.TEXT, allowNull: true },
        address: { type: DataTypes.TEXT, allowNull: true },
        cbu: { type: DataTypes.TEXT, allowNull: true },
        cbuAlias: { type: DataTypes.TEXT, allowNull: true },
        roles: { type: DataTypes.ARRAY(DataTypes.TEXT), allowNull: false },
        contactId: { type: DataTypes.UUID, allowNull: true },
        archivedAt: { type: DataTypes.DATE, allowNull: true },
        anonymizedAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      { sequelize, tableName: "Person", modelName: "Person", freezeTableName: true },
    );
  }
}
