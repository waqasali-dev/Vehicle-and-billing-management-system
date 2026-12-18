-- Hosting on Render: its disk is wiped on every deploy and restart, so the
-- company logo is also kept in the database. Files under uploads/ become a
-- cache that is rebuilt from here when missing.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS logo_data BYTEA;
