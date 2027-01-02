ALTER TABLE admin_accounts ADD COLUMN auth_user_id TEXT;
ALTER TABLE admin_accounts ADD COLUMN auth_email TEXT;
UPDATE admin_accounts SET disabled = 1 WHERE disabled = 0;
ALTER TABLE admin_accounts DROP COLUMN password_hash;
CREATE UNIQUE INDEX admin_accounts_auth_user_id ON admin_accounts(auth_user_id);
CREATE UNIQUE INDEX admin_accounts_auth_email ON admin_accounts(auth_email);
