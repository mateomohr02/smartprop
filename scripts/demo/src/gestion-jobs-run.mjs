// Corre UNA VEZ, a mano, un cron del worker contra la base de la demo de gestion (`node gestion-jobs-run.mjs <job>` con cwd
// `apps/api`, DATABASE_URL del rol `app`). Son las MISMAS funciones que programa el worker (installments-generate,
// adjustments-prepare, management-alerts, management-stats): la demo no espera a que el cron las dispare para tener el mes al dia.
//
// El reloj es el real, salvo que sea antes de las 08:00 locales (America/Argentina/Cordoba, UTC-3): ahi se adelanta a las 10:00
// porque el job de alertas solo actua desde las 07:00 locales (L21). No hay SQL: solo las funciones de la API.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const job = process.argv[2];
const dist = (file) => import(pathToFileURL(join(process.cwd(), "dist", file)).href);

const OFFSET_HOURS = 3;
const clock = {
  now() {
    const real = new Date();
    const localHour = new Date(real.getTime() - OFFSET_HOURS * 3_600_000).getUTCHours();
    return localHour < 8 ? new Date(real.getTime() + (10 - localHour) * 3_600_000) : real;
  },
};

const { createSequelize } = await dist("db/sequelize.js");
const { initModels } = await dist("db/models/index.js");
const sequelize = createSequelize(process.env.DATABASE_URL, { poolMax: 2 });
initModels(sequelize);
const logger = { info() {}, warn: console.warn, error: console.error };
try {
  let summary;
  if (job === "installments") {
    const { generateInstallments } = await dist("worker/jobs/installments-generate.js");
    summary = await generateInstallments({ sequelize, logger }, clock);
  } else if (job === "adjustments") {
    const { runAdjustmentsPrepare } = await dist("worker/jobs/adjustments-prepare.js");
    summary = await runAdjustmentsPrepare({ sequelize, logger }, clock);
  } else if (job === "alerts") {
    const { runManagementAlerts } = await dist("worker/jobs/management-alerts.js");
    summary = await runManagementAlerts({ sequelize, logger }, clock);
  } else if (job === "stats") {
    const { runManagementStats } = await dist("worker/jobs/management-stats.js");
    summary = await runManagementStats({ sequelize, logger }, clock);
  } else {
    throw new Error(`job desconocido: ${String(job)}`);
  }
  process.stdout.write(JSON.stringify(summary) + String.fromCharCode(10));
} finally {
  await sequelize.close();
}
