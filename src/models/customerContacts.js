import { all, get, run } from '../db.js';

/** Additional contacts at a customer/GC -- see schema.sql's comment on customer_contacts for why this is separate from the one contact already on the customer record itself. */
export async function listForCustomer(customerId) {
  return all(
    'SELECT * FROM customer_contacts WHERE customer_id = ? ORDER BY first_name ASC, last_name ASC, id ASC',
    [customerId]
  );
}

export async function addContact(customerId, { firstName, lastName, email }) {
  const { lastInsertRowid } = await run(
    'INSERT INTO customer_contacts (customer_id, first_name, last_name, email) VALUES (?, ?, ?, ?)',
    [customerId, firstName || '', lastName || '', email || '']
  );
  return get('SELECT * FROM customer_contacts WHERE id = ?', [lastInsertRowid]);
}

export async function deleteContact(id) {
  const { changes } = await run('DELETE FROM customer_contacts WHERE id = ?', [id]);
  return changes > 0;
}
