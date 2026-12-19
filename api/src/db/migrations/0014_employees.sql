-- A seller only needs a name and a PIN. The back-office needs a way to sign in: a contact and a password.
ALTER TABLE employees ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE employees DROP CONSTRAINT employees_check;
ALTER TABLE employees ADD CONSTRAINT employees_back_office_access
  CHECK (role = 'seller' OR (password_hash IS NOT NULL AND (email IS NOT NULL OR phone IS NOT NULL)));

-- A PIN is unique in its store: one kept by someone who left could never be given again.
UPDATE employees SET pin_hmac = NULL WHERE status = 'inactive';
ALTER TABLE employees ADD CONSTRAINT employees_inactive_no_pin CHECK (status = 'active' OR pin_hmac IS NULL);

-- The login ignores case, so two addresses that differ only by case would be one account for two people.
ALTER TABLE employees DROP CONSTRAINT employees_email_key;
CREATE UNIQUE INDEX employees_email_key ON employees (lower(email));
