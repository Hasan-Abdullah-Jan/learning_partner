// Embeds routing.yaml in src/routing.generated.ts, so bundlers (Next.js/Turbopack) need no file
// access at run time. Run after editing routing.yaml: pnpm --filter @lp/ai gen:routing
import { readFileSync, writeFileSync } from "node:fs";

const yaml = readFileSync(new URL("../routing.yaml", import.meta.url), "utf8");
writeFileSync(
  new URL("../src/routing.generated.ts", import.meta.url),
  `// Generated from routing.yaml by \`pnpm --filter @lp/ai gen:routing\`. Do not edit: edit routing.yaml.\nexport const ROUTING_YAML = ${JSON.stringify(yaml)};\n`,
);
