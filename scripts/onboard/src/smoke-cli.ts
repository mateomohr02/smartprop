import { smokeMain } from "./smoke-main.js";

const argv = process.argv.slice(2);
if (argv[0] === "--") argv.shift();
const code = await smokeMain(argv, process.env, (line) => {
  console.warn(line);
});
process.exit(code);
