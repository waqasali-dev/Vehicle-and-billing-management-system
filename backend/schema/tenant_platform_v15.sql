-- How customers pay, and the cash box.

-- 1. An invoice records how it was paid. A split payment keeps the amount paid
--    each way, so the cash, bank and transfer totals are always exact.
--    Invoices paid before this stay empty and show as "Not recorded".
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20);
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS paid_cash NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS paid_bank NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS paid_transfer NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE invoice_data DROP CONSTRAINT IF EXISTS chk_invoice_payment_method;
ALTER TABLE invoice_data ADD CONSTRAINT chk_invoice_payment_method
    CHECK (payment_method IS NULL OR payment_method IN ('cash','bank','transfer','split'));
CREATE INDEX IF NOT EXISTS ix_invoice_paid ON invoice_data(company_id, location_id, date_paid);

-- 2. The expenses log also holds money that moves without being a running cost:
--    parts bought for stock (they count as a cost when they are used on a job),
--    cash taken to the bank, and cash put into the box.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS entry_type VARCHAR(20) NOT NULL DEFAULT 'expense';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS reference VARCHAR(60);
ALTER TABLE expenses DROP CONSTRAINT IF EXISTS chk_expense_entry_type;
ALTER TABLE expenses ADD CONSTRAINT chk_expense_entry_type
    CHECK (entry_type IN ('expense','stock','to_bank','cash_in'));

-- 3. The cash in the box at the start of a month, and the profit a garage aims for.
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS cash_start_month DATE;
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS cash_start_amount NUMERIC(14,3);
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS monthly_profit_target NUMERIC(14,3);
