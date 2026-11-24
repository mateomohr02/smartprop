export const STAGING_RAILWAY_PROJECT_ID: string;
export const STAGING_RAILWAY_ENVIRONMENT: string;
export const STAGING_PROXY_SUFFIX: string;
export const ALLOWED_COMMANDS: readonly string[];
export function isStagingProxyHost(host: unknown): boolean;
export function isValidPort(value: unknown): boolean;
export function parseProxyArg(arg: unknown): { host: string; port: string } | null;
export function resolveCommand(args: readonly string[]): string[] | null;
export function buildMarker(projectId: string, database: string): string;
export function parseMarker(raw: unknown): { projectId: string; database: string } | null;
export function parseStagingDatabaseUrl(raw: unknown): { url: URL; database: string } | null;
export function withProxyTarget(
  raw: string,
  proxy: { host: string; port: string },
): { url: string; database: string };
