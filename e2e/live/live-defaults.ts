/**
 * What the live browser check (#51) runs against, each overridable from the environment. The two
 * deploys are ours: the page may contact only them (#51).
 */
export const LIVE_WEB_URL = process.env['LIVE_WEB_URL'] ?? 'https://voyager-web-4pqe.onrender.com';
export const LIVE_API_URL = process.env['LIVE_API_URL'] ?? 'https://voyager-api-6zan.onrender.com';
/** `npm run e2e:live -- --url <target>` sets it. */
export const LIVE_TARGET_URL = process.env['LIVE_TARGET_URL'] ?? 'https://example.com';
