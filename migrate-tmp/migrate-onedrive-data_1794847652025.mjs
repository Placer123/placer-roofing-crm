// One-time migration: imports the real OneDrive SQLite database (customers,
// bids, tasks, ITBs, picklists, users) into the live Postgres database.
// Not part of the app -- run manually, once, then can be deleted.
//
// Usage: DATABASE_URL=... node scripts/migrate-onedrive-data.mjs /path/to/crm.db
//
// Order matters: customers and itbs are inserted first (capturing old-id ->
// new-id maps, since Postgres assigns fresh SERIAL ids rather than reusing
// the SQLite ones), then bids (which reference both), then tasks/documents/
// itb_customers/bid_customers (which reference bids/itbs/customers).
import { DatabaseSync } from 'node:sqlite';
import postgres from '../src/vendor/postgres-js/index.js';
import fs from 'node:fs';

const sqlitePath = process.argv[2];
if (!sqlitePath) throw new Error('Usage: node migrate-onedrive-data.mjs /path/to/crm.db');
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('Set DATABASE_URL');

const lite = new DatabaseSync(sqlitePath, { readOnly: true });
const rows = (table, orderBy = 'id') => lite.prepare(`SELECT * FROM ${table} ORDER BY ${orderBy}`).all();

const sql = postgres(connectionString, { max: 2, ssl: 'prefer', onnotice: () => {} });

async function run() {
  const summary = {};

  // --- users: replace whatever's there with the real 4 -------------------
  await sql`DELETE FROM users`;
  for (const u of rows('users')) {
    await sql`INSERT INTO users
      (username, password_hash, password_salt, display_name, role, rep_label, market, created_at)
      VALUES (${u.username}, ${u.password_hash}, ${u.password_salt}, ${u.display_name}, ${u.role}, ${u.rep_label || ''}, ${u.market || ''}, ${u.created_at})`;
  }
  summary.users = rows('users').length;

  // --- picklists: replace the boot-seeded defaults with the real set -----
  await sql`DELETE FROM picklists`;
  for (const p of rows('picklists')) {
    await sql`INSERT INTO picklists (list_key, label, weight, weight2, sort_order, created_at)
      VALUES (${p.list_key}, ${p.label}, ${p.weight}, ${p.weight2}, ${p.sort_order}, ${p.created_at})`;
  }
  summary.picklists = rows('picklists').length;

  // --- customers -----------------------------------------------------------
  const customerMap = new Map();
  for (const c of rows('customers')) {
    const [{ id }] = await sql`INSERT INTO customers
      (record_type, stage, first_name, last_name, company_name, email, phone, address, city, state, zip, branch, source, assigned_to, notes, market, created_at, updated_at)
      VALUES (${c.record_type}, ${c.stage}, ${c.first_name}, ${c.last_name}, ${c.company_name || ''}, ${c.email || ''}, ${c.phone || ''}, ${c.address || ''}, ${c.city || ''}, ${c.state || ''}, ${c.zip || ''}, ${c.branch || ''}, ${c.source || ''}, ${c.assigned_to || ''}, ${c.notes || ''}, ${c.market || ''}, ${c.created_at}, ${c.updated_at})
      RETURNING id`;
    customerMap.set(c.id, id);
  }
  summary.customers = customerMap.size;

  // --- itbs ------------------------------------------------------------------
  const itbMap = new Map();
  for (const i of rows('itbs')) {
    const [{ id }] = await sql`INSERT INTO itbs
      (project_name, location, due_date, received_date, status, assigned_to, contract_type, vertical_market, notes, market, source_subject, source_from, source_received_at, created_at, updated_at)
      VALUES (${i.project_name}, ${i.location || ''}, ${i.due_date}, ${i.received_date || ''}, ${i.status || ''}, ${i.assigned_to || ''}, ${i.contract_type || ''}, ${i.vertical_market || ''}, ${i.notes || ''}, ${i.market || ''}, ${i.source_subject || ''}, ${i.source_from || ''}, ${i.source_received_at || ''}, ${i.created_at}, ${i.updated_at})
      RETURNING id`;
    itbMap.set(i.id, id);
  }
  summary.itbs = itbMap.size;

  // --- bids --------------------------------------------------------------
  const bidMap = new Map();
  for (const b of rows('bids')) {
    const newCustomerId = b.customer_id ? customerMap.get(b.customer_id) ?? null : null;
    const newItbId = b.itb_id ? itbMap.get(b.itb_id) ?? null : null;
    const [{ id }] = await sql`INSERT INTO bids
      (customer_id, itb_id, project_name, location, price, gm_percent, sales_status, estimator, contract_type, vertical_market, roof_type, squares, market, delivered_date, next_follow_up_date, notes, created_at, updated_at)
      VALUES (${newCustomerId}, ${newItbId}, ${b.project_name || ''}, ${b.location || ''}, ${b.price}, ${b.gm_percent}, ${b.sales_status || ''}, ${b.estimator || ''}, ${b.contract_type || ''}, ${b.vertical_market || ''}, ${b.roof_type || ''}, ${b.squares}, ${b.market || ''}, ${b.delivered_date || ''}, ${b.next_follow_up_date || ''}, ${b.notes || ''}, ${b.created_at}, ${b.updated_at})
      RETURNING id`;
    bidMap.set(b.id, id);
  }
  summary.bids = bidMap.size;

  // --- tasks ---------------------------------------------------------------
  let taskCount = 0;
  for (const t of rows('tasks')) {
    const newCustomerId = t.customer_id ? customerMap.get(t.customer_id) ?? null : null;
    const newBidId = t.bid_id ? bidMap.get(t.bid_id) ?? null : null;
    await sql`INSERT INTO tasks
      (customer_id, bid_id, title, description, due_date, status, assigned_to, notes, email_sent, created_at, updated_at)
      VALUES (${newCustomerId}, ${newBidId}, ${t.title}, ${t.description || ''}, ${t.due_date || ''}, ${t.status}, ${t.assigned_to || ''}, ${t.notes || ''}, ${t.email_sent || 0}, ${t.created_at}, ${t.updated_at})`;
    taskCount++;
  }
  summary.tasks = taskCount;

  // --- documents -------------------------------------------------------------
  let docCount = 0;
  for (const d of rows('documents')) {
    const newCustomerId = d.customer_id ? customerMap.get(d.customer_id) ?? null : null;
    const newBidId = d.bid_id ? bidMap.get(d.bid_id) ?? null : null;
    await sql`INSERT INTO documents (customer_id, bid_id, title, url, doc_type, created_at)
      VALUES (${newCustomerId}, ${newBidId}, ${d.title}, ${d.url}, ${d.doc_type || 'other'}, ${d.created_at})`;
    docCount++;
  }
  summary.documents = docCount;

  // --- itb_customers -----------------------------------------------------
  let itbCustCount = 0;
  for (const ic of rows('itb_customers')) {
    const newItbId = itbMap.get(ic.itb_id);
    const newCustomerId = customerMap.get(ic.customer_id);
    if (newItbId && newCustomerId) {
      await sql`INSERT INTO itb_customers (itb_id, customer_id) VALUES (${newItbId}, ${newCustomerId})
        ON CONFLICT DO NOTHING`;
      itbCustCount++;
    }
  }
  summary.itb_customers = itbCustCount;

  // --- bid_customers -------------------------------------------------------
  let bidCustCount = 0;
  for (const bc of rows('bid_customers')) {
    const newBidId = bidMap.get(bc.bid_id);
    const newCustomerId = customerMap.get(bc.customer_id);
    if (newBidId && newCustomerId) {
      await sql`INSERT INTO bid_customers (bid_id, customer_id) VALUES (${newBidId}, ${newCustomerId})
        ON CONFLICT DO NOTHING`;
      bidCustCount++;
    }
  }
  summary.bid_customers = bidCustCount;

  // --- close_day_rules -----------------------------------------------------
  let closeDayCount = 0;
  for (const r of rows('close_day_rules')) {
    await sql`INSERT INTO close_day_rules (contract_type, vertical_market, days, updated_at)
      VALUES (${r.contract_type}, ${r.vertical_market}, ${r.days}, ${r.updated_at})
      ON CONFLICT DO NOTHING`;
    closeDayCount++;
  }
  summary.close_day_rules = closeDayCount;

  // Write the itb id map out for the attachment-upload step, which runs
  // separately over HTTP (attachments are files on disk, not DB rows alone).
  fs.writeFileSync(
    new URL('./migration-itb-map.json', import.meta.url),
    JSON.stringify(Object.fromEntries(itbMap))
  );

  console.log(JSON.stringify(summary, null, 2));
  await sql.end();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
