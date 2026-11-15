import { releaseMain } from "./release-main.js";

const argv = process.argv.slice(2);
if (argv[0] === "--") argv.shift();
const code = await releaseMain(
  argv,
  process.env,
  process.env["INIT_CWD"] ?? process.cwd(),
  (line) => {
    console.warn(line);
  },
);
process.exit(code);
