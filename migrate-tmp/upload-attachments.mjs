// One-time: logs in as the throwaway migration_temp_admin account, uploads
// the 14 recovered ITB email attachments to their matching (already
// migrated) ITBs over the live app's own upload endpoint, then deletes that
// throwaway account directly from the database. Safe to run once.
//
// Usage: node upload-attachments.mjs /path/to/unzipped/attachments/dir
import fs from 'node:fs';
import path from 'node:path';
import postgres from '../src/vendor/postgres-js/index.js';

const BASE_URL = 'https://placer-roofing-crm.replit.app';
const dir = process.argv[2];
if (!dir) throw new Error('Usage: node upload-attachments.mjs /path/to/attachments/dir');

// [stored_filename, original_name, new_itb_id]
const ATTACHMENTS = [
  ['d020c176-9665-424e-baf3-0e843e22500c.msg', 'Fw_ Bid Invite_ Orangevale Self Storage Hickory Avenue _ Oran___.msg', 7],
  ['a3ce44da-f0ee-411a-9e01-1635f0fc8490.msg', 'FW_ Joint Trench Drawings Have been Uploaded - 3890 Depot Road.msg', 8],
  ['817e68d5-b04b-4d32-bba4-e703f5bd6977.msg', 'FW_ Bid Invite_ Orangevale Self Storage_ CA (Due 10_16_2026) ___.msg', 7],
  ['2b326321-4e38-4c12-b8ed-fdd94cdb6196.msg', 'FW_ Bid Invite_ Scout Elite Sacramento BTS (Design_Build) - S___.msg', 9],
  ['7e7f72d6-fd13-4f23-9fc8-841412558be8.msg', 'FW_ Bid Invite_ Goldfish Roseville Project.msg', 10],
  ['c7cd8998-cf47-49aa-902c-e986fd3aa94b.msg', 'FW_ Addendum 01 - RFI Responses - Elite Flowers Scout Cold.msg', 11],
  ['a895f8b6-4f94-4d6f-8f97-f1a12a62cca4.msg', 'FW_ Shannon Curry_ Invitation to Bid_ Baseline Marketplace Phase 2 - Parcels 14_ 16_ 26 - Roseville_ CA.msg', 12],
  ['a7e9bed2-1ce6-41d1-8760-4951761c10ee.msg', 'FW_ Bid Invite_ Roseville Baseline Marketplace _ Phase 2 Buil___.msg', 13],
  ['8d25dac8-3449-4135-8fef-94b2d2fc785f.msg', 'FW_ Bid Invite_ Amazon OGS8 Stockton Project.msg', 14],
  ['d93bfc5f-8b24-4be0-a51f-fa78b4f0f3c4.msg', 'Bid Invite_ Hopewell - Reems & Northern GMP Project.msg', 15],
  ['368611ff-3f19-4d8a-b3bc-88e83b7b0401.msg', 'Job Walk 10_21 @ 9am - Empower College Prep- Remodel.msg', 16],
  ['8fb328ad-0a54-4a52-8c4c-a378fb8678c5.msg', 'FW_ Invitation to Bid - Rolling Hills Clinic - Red Bluff_ CA.msg', 17],
  ['789860cc-5d67-44bb-b2d8-cb1de58a1500.msg', 'FW_ Invitation to Bid - New Industrial_Manufacturing Building_ Morgan Hill.msg', 18],
  ['e956511b-5bcd-4e62-9ca5-50b1996b6bad.msg', 'FW_ Invitation to Bid - Christ Church Youth Building.msg', 19],
];

async function login() {
  const res = await fetch(`${BASE_URL}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'migration_temp_admin', password: 'Temp-Migration-2026!' }),
    redirect: 'manual',
  });
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) throw new Error(`Login failed (status ${res.status}) -- no cookie set`);
  return setCookie.split(';')[0];
}

async function uploadOne(cookie, { storedFilename, originalName, itbId }) {
  const filePath = path.join(dir, storedFilename);
  const buffer = fs.readFileSync(filePath);
  const url = `${BASE_URL}/bid-calendar/itbs/${itbId}/attachments?filename=${encodeURIComponent(originalName)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie },
    body: buffer,
  });
  const body = await res.text();
  return { itbId, originalName, status: res.status, ok: res.status === 201, body: body.slice(0, 200) };
}

async function run() {
  const cookie = await login();
  console.log('Logged in as temp admin.');

  const results = [];
  for (const [storedFilename, originalName, itbId] of ATTACHMENTS) {
    const r = await uploadOne(cookie, { storedFilename, originalName, itbId });
    results.push(r);
    console.log(`itb ${itbId}: ${r.ok ? 'OK' : 'FAILED'} (${r.status}) -- ${originalName}`);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} attachments uploaded.`);
  if (failed.length) {
    console.log('Failures:', JSON.stringify(failed, null, 2));
  }

  const connectionString = process.env.DATABASE_URL;
  if (connectionString) {
    const sql = postgres(connectionString, { max: 1, ssl: 'prefer', onnotice: () => {} });
    await sql`DELETE FROM users WHERE username = 'migration_temp_admin'`;
    await sql.end();
    console.log('Deleted migration_temp_admin.');
  } else {
    console.log('DATABASE_URL not set -- delete migration_temp_admin manually from the Users page.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
