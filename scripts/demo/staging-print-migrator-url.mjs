// Ayudante de `staging-run.mjs`: escribe la URL del rol migrator (variable del servicio `release`) en la salida estandar,
// que el padre captura en memoria. No se usa a mano.
process.stdout.write(process.env.MIGRATOR_DATABASE_URL ?? "");
