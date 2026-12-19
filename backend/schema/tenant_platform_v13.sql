-- The app relies on these triggers, but a database set up from scratch (Neon)
-- never received them: parts used on a job did not come off the stock count, a
-- job's total and its unpaid invoice did not follow its items, and bookings did
-- not follow the job's status. Same definitions as the triggers_*.sql files.
-- (The old staff/user sync is left out on purpose: one login can now work at
-- several companies, so the routes handle that.)

-- ============================================================================
-- 3NF FINANCIAL TOTALS SYNCHRONIZATION TRIGGER (Section 3.1 Issue 1)
-- Automatically synchronizes work_order_data.total_cost and pending invoice_data.subtotal
-- whenever work_order_items are inserted, updated, or deleted.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_sync_work_order_totals()
RETURNS TRIGGER AS $$
DECLARE
    target_wo_id VARCHAR(30);
    new_subtotal NUMERIC(10, 2);
    dec_places INT;
BEGIN
    IF (TG_OP = 'DELETE') THEN
        target_wo_id := OLD.work_order_id;
    ELSE
        target_wo_id := NEW.work_order_id;
    END IF;

    -- Read active currency decimal precision from this garage's settings
    SELECT COALESCE(s.currency_decimals, 2)
    INTO dec_places
    FROM work_order_data w
    JOIN workshop_settings s ON s.company_id = w.company_id AND s.location_id = w.location_id
    WHERE w.work_order_id = target_wo_id;
    dec_places := COALESCE(dec_places, 2);

    -- Calculate current sum of line items for the work order
    SELECT COALESCE(SUM(total_price), 0.00)
    INTO new_subtotal
    FROM work_order_items
    WHERE work_order_id = target_wo_id;

    -- Update work_order_data.total_cost directly
    UPDATE work_order_data
    SET total_cost = new_subtotal,
        updated_at = CURRENT_TIMESTAMP
    WHERE work_order_id = target_wo_id;

    -- Update pending invoice subtotal and tax_amount using active currency precision
    UPDATE invoice_data
    SET subtotal = new_subtotal,
        tax_amount = ROUND(new_subtotal * (tax_percentage / 100.0), dec_places)
    WHERE work_order_id = target_wo_id
      AND status = 'pending';

    IF (TG_OP = 'DELETE') THEN
        RETURN OLD;
    ELSE
        RETURN NEW;
    END IF;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_work_order_totals ON work_order_items;

CREATE TRIGGER trg_sync_work_order_totals
AFTER INSERT OR UPDATE OR DELETE ON work_order_items
FOR EACH ROW
EXECUTE FUNCTION fn_sync_work_order_totals();

-- ============================================================================
-- INVENTORY BATCH & CATALOG STOCK SYNCHRONIZATION TRIGGER (Section 3.1 SEC-09)
-- Automatically synchronizes inventory_data.stock_quantity with the sum of
-- inventory_batches.quantity_remaining whenever batches are modified.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_sync_inventory_batch_stock()
RETURNS TRIGGER AS $$
DECLARE
    target_part_id INT;
    total_remaining INT;
BEGIN
    IF (TG_OP = 'DELETE') THEN
        target_part_id := OLD.part_id;
    ELSE
        target_part_id := NEW.part_id;
    END IF;

    -- Compute true remaining stock across all active batches for this part
    SELECT COALESCE(SUM(quantity_remaining), 0)
    INTO total_remaining
    FROM inventory_batches
    WHERE part_id = target_part_id;

    -- Update catalog stock quantity to guarantee 100% synchronization
    UPDATE inventory_data
    SET stock_quantity = total_remaining
    WHERE part_id = target_part_id;

    IF (TG_OP = 'DELETE') THEN
        RETURN OLD;
    ELSE
        RETURN NEW;
    END IF;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_inventory_batch_stock ON inventory_batches;

CREATE TRIGGER trg_sync_inventory_batch_stock
AFTER INSERT OR UPDATE OR DELETE ON inventory_batches
FOR EACH ROW
EXECUTE FUNCTION fn_sync_inventory_batch_stock();

-- ============================================================================
-- STATE MACHINE SYNCHRONIZATION TRIGGERS (Section 3.1 Issue 4)
-- Harmonizes status between appointments and work_order_data so workshop bay
-- occupancy, check-in, repair progression, and completion stay in lockstep.
-- Uses pg_trigger_depth() to prevent trigger recursion loops.
-- ============================================================================

-- 1. Appointment status changes propagate to linked Work Order
CREATE OR REPLACE FUNCTION fn_sync_appointment_to_work_order()
RETURNS TRIGGER AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        RETURN NEW;
    END IF;

    IF NEW.work_order_id IS NOT NULL AND (OLD.status IS DISTINCT FROM NEW.status) THEN
        IF NEW.status = 'in_bay' THEN
            UPDATE work_order_data
            SET status = 'in_progress',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status IN ('received', 'scheduled');
        ELSIF NEW.status = 'completed' THEN
            UPDATE work_order_data
            SET status = 'completed',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status NOT IN ('completed', 'cancelled');
        ELSIF NEW.status IN ('cancelled', 'no_show') THEN
            UPDATE work_order_data
            SET status = 'cancelled',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status IN ('received', 'scheduled');
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_appointment_to_work_order ON appointments;

CREATE TRIGGER trg_sync_appointment_to_work_order
AFTER UPDATE OF status ON appointments
FOR EACH ROW
EXECUTE FUNCTION fn_sync_appointment_to_work_order();


-- 2. Work Order status changes propagate to linked Appointment
CREATE OR REPLACE FUNCTION fn_sync_work_order_to_appointment()
RETURNS TRIGGER AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        RETURN NEW;
    END IF;

    IF (OLD.status IS DISTINCT FROM NEW.status) THEN
        IF NEW.status IN ('in_progress', 'diagnosed', 'approved', 'quality_check') THEN
            UPDATE appointments
            SET status = 'in_bay',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status = 'confirmed';
        ELSIF NEW.status IN ('completed', 'ready') THEN
            UPDATE appointments
            SET status = 'completed',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status NOT IN ('completed', 'cancelled', 'no_show');
        ELSIF NEW.status = 'cancelled' THEN
            UPDATE appointments
            SET status = 'cancelled',
                updated_at = CURRENT_TIMESTAMP
            WHERE work_order_id = NEW.work_order_id
              AND status IN ('confirmed', 'in_bay');
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_work_order_to_appointment ON work_order_data;

CREATE TRIGGER trg_sync_work_order_to_appointment
AFTER UPDATE OF status ON work_order_data
FOR EACH ROW
EXECUTE FUNCTION fn_sync_work_order_to_appointment();
