// Registered customers keep their original IDs. Guest codes belong to a verified
// checkout phone and never grant account or receipt access.
export const customerHistorySchema = [
  `CREATE TABLE IF NOT EXISTS customer_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    account_id INTEGER UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
    guest_phone TEXT UNIQUE,
    CHECK ((account_id IS NULL) <> (guest_phone IS NULL))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_guest_checkout_history ON orders(verified_phone,id DESC)
    WHERE customer_id IS NULL AND source='website'`,
  `CREATE TRIGGER IF NOT EXISTS customer_account_code AFTER INSERT ON customers BEGIN
    INSERT INTO customer_codes(code,account_id) VALUES(printf('NC-C-%06d',NEW.id),NEW.id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS customer_guest_code AFTER INSERT ON orders
    WHEN NEW.customer_id IS NULL AND NEW.source='website' AND NEW.verified_phone<>''
    BEGIN
      INSERT INTO customer_codes(code,guest_phone) VALUES(printf('NC-G-%06d',NEW.id),NEW.verified_phone)
      ON CONFLICT(guest_phone) DO NOTHING;
    END`,
  `INSERT INTO customer_codes(code,account_id)
    SELECT printf('NC-C-%06d',id),id FROM customers WHERE 1 ON CONFLICT(account_id) DO NOTHING`,
  `INSERT INTO customer_codes(code,guest_phone)
    SELECT printf('NC-G-%06d',MIN(id)),verified_phone FROM orders
    WHERE customer_id IS NULL AND source='website' AND verified_phone<>''
    GROUP BY verified_phone ON CONFLICT(guest_phone) DO NOTHING`,
  `CREATE VIEW IF NOT EXISTS crm_customer_orders AS
    SELECT o.id order_id,k.code customer_code FROM orders o JOIN customer_codes k ON k.account_id=o.customer_id
    UNION ALL
    SELECT o.id,k.code FROM orders o JOIN customer_codes k ON k.guest_phone=o.verified_phone
    WHERE o.customer_id IS NULL AND o.source='website'`,
  `CREATE VIEW IF NOT EXISTS crm_customer_directory AS
    SELECT c.id,k.code customer_code,c.name,c.phone,COALESCE(NULLIF(c.email,''),p.login_email,g.email) email,
      c.governorate,c.address,c.created_at,1 has_account,a.phone_verified_at
    FROM customer_codes k JOIN customers c ON c.id=k.account_id
    LEFT JOIN customer_accounts a ON a.customer_id=c.id
    LEFT JOIN customer_passwords p ON p.customer_id=c.id
    LEFT JOIN google_accounts g ON g.customer_id=c.id
    UNION ALL
    SELECT -k.id,k.code,COALESCE(NULLIF(o.guest_name,''),'ضيف'),k.guest_phone,
      o.customer_email,o.governorate_name,o.delivery_address,o.created_at,0,NULL
    FROM customer_codes k JOIN orders o ON o.id=(
      SELECT id FROM orders WHERE customer_id IS NULL AND source='website' AND verified_phone=k.guest_phone
      ORDER BY id DESC LIMIT 1)
    WHERE k.guest_phone IS NOT NULL`,
];
