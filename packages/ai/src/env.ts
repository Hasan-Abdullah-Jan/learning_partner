import { DEV_COMPANION_HANDLERS } from "./companion/dev";
import { gatewayFromEnv, type Meter, type SpendLookup } from "./gateway";

/**
 * The gateway for this process, configured from environment variables (see gatewayFromEnv).
 * With AI_TEXT_PROVIDER=local, the companion's development stand-ins answer text tasks.
 */
export function createGatewayFromEnv(
  options: { meter?: Meter; spend?: SpendLookup } = {},
  env: NodeJS.ProcessEnv = process.env,
) {
  return gatewayFromEnv({ ...options, localHandlers: DEV_COMPANION_HANDLERS }, env);
}
