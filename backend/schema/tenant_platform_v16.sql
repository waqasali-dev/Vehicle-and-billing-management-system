-- Everything the reports use can be entered, and corrected, by the garage admin.

-- 1. Money keeps three decimals (rials have 1000 baisa). Generated columns are
--    rebuilt because their inputs change type.
ALTER TABLE work_order_items DROP COLUMN total_price;
ALTER TABLE work_order_items ALTER COLUMN unit_price TYPE NUMERIC(14,3);
ALTER TABLE work_order_items ADD COLUMN total_price NUMERIC(14,3) GENERATED ALWAYS AS (quantity_or_hours * unit_price) STORED;

ALTER TABLE work_order_data ALTER COLUMN estimated_cost TYPE NUMERIC(14,3), ALTER COLUMN total_cost TYPE NUMERIC(14,3);
ALTER TABLE work_order_item_allocations ALTER COLUMN unit_cost TYPE NUMERIC(14,3), ALTER COLUMN unit_price TYPE NUMERIC(14,3);
ALTER TABLE inventory_data ALTER COLUMN unit_cost TYPE NUMERIC(14,3), ALTER COLUMN selling_price TYPE NUMERIC(14,3);
ALTER TABLE inventory_batches ALTER COLUMN unit_cost TYPE NUMERIC(14,3), ALTER COLUMN selling_price TYPE NUMERIC(14,3);
ALTER TABLE inventory_price_history
    ALTER COLUMN old_unit_cost TYPE NUMERIC(14,3), ALTER COLUMN new_unit_cost TYPE NUMERIC(14,3),
    ALTER COLUMN old_selling_price TYPE NUMERIC(14,3), ALTER COLUMN new_selling_price TYPE NUMERIC(14,3);

-- 2. A discount the garage gives on an invoice, taken off before VAT.
ALTER TABLE invoice_data DROP COLUMN total_amount;
ALTER TABLE invoice_data
    ALTER COLUMN subtotal TYPE NUMERIC(14,3), ALTER COLUMN tax_amount TYPE NUMERIC(14,3), ALTER COLUMN referral_credit_amount TYPE NUMERIC(14,3);
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);
ALTER TABLE invoice_data ADD COLUMN total_amount NUMERIC(14,3)
    GENERATED ALWAYS AS (GREATEST(0, subtotal - discount_amount + tax_amount - referral_credit_amount)) STORED;

-- 3. What a job line cost the garage when it did not come from its own stock: a
--    part bought for that one car, or work done by someone outside.
ALTER TABLE work_order_items ADD COLUMN IF NOT EXISTS bought_cost NUMERIC(14,3) CHECK (bought_cost >= 0);

-- 4. Paying a supplier from the stock or job screen also writes the entry in the
--    expenses log. The link lets a later correction fix both.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS source VARCHAR(40);
CREATE INDEX IF NOT EXISTS ix_expenses_source ON expenses(source) WHERE source IS NOT NULL;

-- 5. The unpaid invoice follows the job's lines, now with the discount.
CREATE OR REPLACE FUNCTION fn_sync_work_order_totals()
RETURNS TRIGGER AS $$
DECLARE
    target_wo_id VARCHAR(30);
    new_subtotal NUMERIC(14, 3);
    dec_places INT;
BEGIN
    target_wo_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.work_order_id ELSE NEW.work_order_id END;

    SELECT COALESCE(s.currency_decimals, 2) INTO dec_places
    FROM work_order_data w
    JOIN workshop_settings s ON s.company_id = w.company_id AND s.location_id = w.location_id
    WHERE w.work_order_id = target_wo_id;
    dec_places := COALESCE(dec_places, 2);

    SELECT ROUND(COALESCE(SUM(total_price), 0), dec_places) INTO new_subtotal
    FROM work_order_items WHERE work_order_id = target_wo_id;

    UPDATE work_order_data SET total_cost = new_subtotal, updated_at = CURRENT_TIMESTAMP WHERE work_order_id = target_wo_id;

    UPDATE invoice_data
    SET subtotal = new_subtotal,
        discount_amount = LEAST(discount_amount, new_subtotal),
        tax_amount = ROUND((new_subtotal - LEAST(discount_amount, new_subtotal)) * (tax_percentage / 100.0), dec_places)
    WHERE work_order_id = target_wo_id AND status = 'pending';

    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
