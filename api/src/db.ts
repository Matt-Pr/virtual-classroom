import pg from "pg";

// پارامترهای اتصال از PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE خوانده می‌شوند.
export const pool = new pg.Pool({
  max: 8,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export async function pingDatabase(): Promise<boolean> {
  try {
    await pool.query("select 1");
    return true;
  } catch {
    return false;
  }
}
