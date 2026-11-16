// One-time: adds a single throwaway admin login so Claude can upload the
// 14 recovered ITB email attachments over HTTP. Delete this user afterward
// from the live app's Users page -- it is never a real login.
import postgres from '../src/vendor/postgres-js/index.js';
import crypto from 'node:crypto';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('Set DATABASE_URL');
const sql = postgres(connectionString, { max: 1, ssl: 'prefer', onnotice: () => {} });

const { hash, salt } = hashPassword('Temp-Migration-2026!');
await sql`DELETE FROM users WHERE username = 'migration_temp_admin'`;
await sql`INSERT INTO users (username, password_hash, password_salt, display_name, role, rep_label, market)
  VALUES ('migration_temp_admin', ${hash}, ${salt}, 'Migration Temp', 'manager', '', '')`;

console.log('temp admin created');
await sql.end();
