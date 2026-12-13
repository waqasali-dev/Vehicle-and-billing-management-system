-- Fix: enforce_same_company_relationships() referenced NEW.part_id etc. in
-- combined IF conditions, which errors on tables lacking those columns
-- (e.g. 'record "new" has no field "part_id"' during vehicle intake).

CREATE OR REPLACE FUNCTION enforce_same_company_relationships()
RETURNS TRIGGER AS $$
BEGIN
  -- Branch on the table first. PL/pgSQL does not short-circuit AND/OR, so a
  -- NEW.<column> reference must only appear inside the branch of a table that
  -- actually has that column.
  IF TG_TABLE_NAME='vehicles' THEN
    IF NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'vehicle owner must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='inventory_batches' THEN
    IF NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'inventory batch part must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='inventory_price_history' THEN
    IF NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id)
       OR (NEW.batch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_batches WHERE batch_id=NEW.batch_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'inventory history references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_data' THEN
    IF NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id)
       OR (NEW.assigned_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.assigned_staff_id AND company_id=NEW.company_id))
       OR (NEW.service_advisor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.service_advisor_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'work order vehicle and staff must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_items' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)
       OR (NEW.part_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'work order item references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_media' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'work order media must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_item_allocations' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_items WHERE item_id=NEW.item_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM inventory_batches WHERE batch_id=NEW.batch_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'inventory allocations must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='invoice_data' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'invoice references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='appointments' THEN
    IF NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM workshop_bays WHERE bay_id=NEW.bay_id AND company_id=NEW.company_id)
       OR (NEW.work_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'appointment references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='scheduled_tasks' THEN
    IF (NEW.work_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id))
       OR (NEW.vehicle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id))
       OR (NEW.assigned_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.assigned_staff_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'scheduled task references must belong to the same garage company';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
