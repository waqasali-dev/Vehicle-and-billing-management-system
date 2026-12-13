/**
 * Shared transactional helpers for restoring inventory batches & allocations.
 * Only restores verified recorded allocations so zero-stock items never fabricate phantom inventory.
 */

export async function restoreWorkOrderItemInventory(client, item) {
    if (!item || item.item_type !== "part" || !item.part_id) {
        return false;
    }

    const allocRes = await client.query(
        "SELECT allocation_id, batch_id, quantity FROM work_order_item_allocations WHERE item_id = $1 FOR UPDATE;",
        [item.item_id]
    );

    if (allocRes.rows.length === 0) {
        return false;
    }

    for (const alloc of allocRes.rows) {
        await client.query(
            `UPDATE inventory_batches
             SET quantity_remaining = quantity_remaining + $1, updated_at = CURRENT_TIMESTAMP
             WHERE batch_id = $2;`,
            [alloc.quantity, alloc.batch_id]
        );
    }

    await client.query("DELETE FROM work_order_item_allocations WHERE item_id = $1;", [item.item_id]);
    return true;
}

export async function restoreWorkOrderInventory(client, workOrderId) {
    if (!workOrderId) return 0;

    const allocatedParts = await client.query(
        `SELECT item_id, part_id, item_type, quantity_or_hours
         FROM work_order_items
         WHERE work_order_id = $1 AND item_type = 'part' AND part_id IS NOT NULL;`,
        [workOrderId]
    );

    let restoredCount = 0;
    for (const partItem of allocatedParts.rows) {
        const restored = await restoreWorkOrderItemInventory(client, partItem);
        if (restored) restoredCount += 1;
    }
    return restoredCount;
}
