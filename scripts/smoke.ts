import { join } from "node:path";
import { runSmoke } from "./smoke/smoke-utils.ts";

if (import.meta.main) process.exit(runSmoke(join(import.meta.dir, ".."), process.argv.slice(2)));
