-- Init de Postgres (solo en el primer arranque de un volumen vacio).
-- La base (POSTGRES_DB) ya la crea la imagen; aca solo se habilitan las extensiones.
-- Los roles de DB (app, migrator, readonly) y las politicas RLS son de M1-03: NO van aca.
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist; -- gestion (D47): EXCLUDE de solapamiento de contratos
