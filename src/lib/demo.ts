export const DEMO_DATABASE_URL = "file:./velibery-demo.db";
export const DEMO_DATABASE_MARKER = "deployment.demo";
export const LEGACY_DEMO_PASSWORD = "velibery2026";

export function isDemo(): boolean {
  return process.env.VELIBERI_MODE === "demo" && process.env.DATABASE_URL === DEMO_DATABASE_URL;
}
