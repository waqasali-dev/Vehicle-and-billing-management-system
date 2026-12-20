import express from "express";
import pool from "../db.js";
import { getCache, setCache, deleteCachePattern } from "../redis.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";

import { RECEIVED_AT, readCost, readDay, readPaidWith, recordPurchase } from "../utils/purchases.js";

const router = express.Router();
router.use(authenticateToken);
router.use(requireRole(["admin", "staff"]));

// GET /api/inventory & GET /api/inventory/items - Fetch all inventory parts with batch-aware valuation and KPI metrics
export const handleGetInventory = async (req, res) => {
    const cacheKey = "garage:cache:inventory:all";

    try {
        // 1. Check Redis Cache
        const cached = await getCache(cacheKey);
        if (cached) {
            return res.json({ success: true, source: "redis", ...cached });
        }

        // 2. Fetch workshop settings (currency, decimals, and valuation_method)
        let currSymbol = "$";
        let currDecimals = 2;
        let valuationMethod = "fifo";
        try {
            const sRes = await pool.query(
                "SELECT currency_symbol, currency_decimals, COALESCE(valuation_method, 'fifo') AS valuation_method FROM workshop_settings WHERE location_id = NULLIF(current_setting('app.location_id', true),'')::bigint"
            );
            if (sRes.rows.length > 0) {
                if (sRes.rows[0].currency_symbol) currSymbol = sRes.rows[0].currency_symbol;
                if (Number.isInteger(sRes.rows[0].currency_decimals)) currDecimals = Math.max(0, Math.min(4, sRes.rows[0].currency_decimals));
                if (sRes.rows[0].valuation_method) valuationMethod = sRes.rows[0].valuation_method;
            }
        } catch (e) {
            console.warn("Notice: Failed to fetch settings in inventory:", e.message);
        }

        const isPrefixChar = ['$', '€', '£', '₹', '¥'].includes(currSymbol);

        // 3. Fetch all parts with batch metrics & pricing
        const itemsQuery = `
            SELECT 
                i.part_id,
                i.sku,
                i.part_name AS name,
                i.category,
                i.stock_quantity AS stock,
                i.reorder_threshold,
                i.unit_cost,
                i.selling_price,
                i.created_at,
                COUNT(b.batch_id) FILTER (WHERE b.quantity_remaining > 0)::int AS active_batches_count,
                COUNT(b.batch_id)::int AS total_batches_count,
                COALESCE(SUM(b.quantity_remaining), i.stock_quantity)::int AS batch_stock_total,
                -- FIFO next available batch (oldest batch with stock)
                (
                    SELECT b_fifo.selling_price 
                    FROM inventory_batches b_fifo 
                    WHERE b_fifo.part_id = i.part_id AND b_fifo.quantity_remaining > 0 
                    ORDER BY b_fifo.created_at ASC, b_fifo.batch_id ASC LIMIT 1
                ) AS fifo_selling_price,
                (
                    SELECT b_fifo.unit_cost 
                    FROM inventory_batches b_fifo 
                    WHERE b_fifo.part_id = i.part_id AND b_fifo.quantity_remaining > 0 
                    ORDER BY b_fifo.created_at ASC, b_fifo.batch_id ASC LIMIT 1
                ) AS fifo_unit_cost,
                -- LIFO next available batch (newest batch with stock)
                (
                    SELECT b_lifo.selling_price 
                    FROM inventory_batches b_lifo 
                    WHERE b_lifo.part_id = i.part_id AND b_lifo.quantity_remaining > 0 
                    ORDER BY b_lifo.created_at DESC, b_lifo.batch_id DESC LIMIT 1
                ) AS lifo_selling_price,
                (
                    SELECT b_lifo.unit_cost 
                    FROM inventory_batches b_lifo 
                    WHERE b_lifo.part_id = i.part_id AND b_lifo.quantity_remaining > 0 
                    ORDER BY b_lifo.created_at DESC, b_lifo.batch_id DESC LIMIT 1
                ) AS lifo_unit_cost
            FROM inventory_data i
            LEFT JOIN inventory_batches b ON i.part_id = b.part_id
            GROUP BY i.part_id
            ORDER BY i.created_at DESC, i.part_name ASC;
        `;
        const itemsResult = await pool.query(itemsQuery);

        // 4. Compute statuses, effective pricing by valuation method, and formatted currency
        const formattedItems = itemsResult.rows.map((item) => {
            const stock = parseInt(item.stock, 10) || 0;
            const parsedThresh = parseInt(item.reorder_threshold, 10);
            const threshold = Number.isNaN(parsedThresh) ? 5 : parsedThresh;
            const defaultUnitCost = parseFloat(item.unit_cost) || 0;
            const defaultSellingPrice = parseFloat(item.selling_price) || 0;

            const fifoSelling = item.fifo_selling_price !== null ? parseFloat(item.fifo_selling_price) : defaultSellingPrice;
            const fifoCost = item.fifo_unit_cost !== null ? parseFloat(item.fifo_unit_cost) : defaultUnitCost;

            const lifoSelling = item.lifo_selling_price !== null ? parseFloat(item.lifo_selling_price) : defaultSellingPrice;
            const lifoCost = item.lifo_unit_cost !== null ? parseFloat(item.lifo_unit_cost) : defaultUnitCost;

            let effectiveSellingPriceNum = defaultSellingPrice;
            let effectiveUnitCostNum = defaultUnitCost;

            if (valuationMethod === "fifo") {
                effectiveSellingPriceNum = fifoSelling;
                effectiveUnitCostNum = fifoCost;
            } else if (valuationMethod === "lifo") {
                effectiveSellingPriceNum = lifoSelling;
                effectiveUnitCostNum = lifoCost;
            } else {
                // Normal / standard
                effectiveSellingPriceNum = defaultSellingPrice;
                effectiveUnitCostNum = defaultUnitCost;
            }

            let status = "Optimal";
            let statusType = "success";

            if (stock <= 0) {
                status = "Out of Stock";
                statusType = "error";
            } else if (stock <= threshold) {
                status = "Low Stock";
                statusType = "warning";
            }

            const formattedUnitCost = isPrefixChar ? `${currSymbol}${effectiveUnitCostNum.toFixed(currDecimals)}` : `${currSymbol} ${effectiveUnitCostNum.toFixed(currDecimals)}`;
            const formattedSellingPrice = isPrefixChar ? `${currSymbol}${effectiveSellingPriceNum.toFixed(currDecimals)}` : `${currSymbol} ${effectiveSellingPriceNum.toFixed(currDecimals)}`;

            return {
                part_id: item.part_id,
                sku: item.sku,
                name: item.name,
                part_name: item.name,
                category: item.category,
                stock: stock,
                stock_quantity: stock,
                reorder_threshold: threshold,
                unit_cost: effectiveUnitCostNum,
                selling_price: effectiveSellingPriceNum,
                base_unit_cost: defaultUnitCost,
                base_selling_price: defaultSellingPrice,
                fifo_selling_price: fifoSelling,
                fifo_unit_cost: fifoCost,
                lifo_selling_price: lifoSelling,
                lifo_unit_cost: lifoCost,
                active_batches_count: item.active_batches_count || 0,
                total_batches_count: item.total_batches_count || 0,
                unitCost: formattedUnitCost,
                sellingPrice: formattedSellingPrice,
                status: status,
                statusType: statusType,
                created_at: item.created_at,
            };
        });

        // 5. Compute KPI Metrics
        let totalVal = 0;
        let lowStockCount = 0;
        let outOfStockCount = 0;
        let totalQuantity = 0;
        const categorySet = new Set();

        formattedItems.forEach((it) => {
            totalVal += it.stock * it.unit_cost;
            totalQuantity += it.stock;
            categorySet.add(it.category);
            if (it.statusType === "warning") lowStockCount++;
            if (it.statusType === "error") outOfStockCount++;
        });

        const formattedTotalVal = isPrefixChar 
            ? `${currSymbol}${totalVal.toLocaleString("en-US", { minimumFractionDigits: currDecimals, maximumFractionDigits: currDecimals })}`
            : `${currSymbol} ${totalVal.toLocaleString("en-US", { minimumFractionDigits: currDecimals, maximumFractionDigits: currDecimals })}`;

        const kpiStats = {
            totalValue: formattedTotalVal,
            totalValueRaw: totalVal,
            lowStockAlerts: lowStockCount + outOfStockCount,
            lowStockCount,
            outOfStockCount,
            totalItems: totalQuantity,
            totalSKUs: formattedItems.length,
            categoriesCount: categorySet.size,
            valuation_method: valuationMethod,
        };

        const responsePayload = {
            data: formattedItems,
            kpi: kpiStats,
            valuation_method: valuationMethod,
        };

        // 6. Save to Redis Cache (TTL: 5 minutes)
        await setCache(cacheKey, responsePayload, 300);

        res.json({ success: true, source: "postgres", ...responsePayload });
    } catch (err) {
        console.error("Error fetching inventory:", err);
        res.status(500).json({ error: "Failed to fetch inventory from database", details: err.message });
    }
};

router.get("/", handleGetInventory);
router.get("/items", handleGetInventory);

// GET /api/inventory/categories - List unique categories with Redis caching
router.get("/categories", async (req, res) => {
    const cacheKey = "garage:cache:inventory:categories";
    try {
        const cached = await getCache(cacheKey);
        if (cached) {
            return res.json({ success: true, source: "redis", data: cached });
        }

        const result = await pool.query(
            "SELECT DISTINCT category FROM inventory_data WHERE category IS NOT NULL ORDER BY category ASC;"
        );
        const categories = result.rows.map((r) => r.category);
        await setCache(cacheKey, categories, 600);
        res.json({ success: true, source: "postgres", data: categories });
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch categories", details: err.message });
    }
});

// GET /api/inventory/:id/details - Comprehensive Item Details with Active Batches, Price History, and Graph Data
router.get("/:id/details", async (req, res) => {
    const { id } = req.params;
    const partId = parseInt(id, 10);

    if (isNaN(partId)) {
        return res.status(400).json({ error: "Invalid part ID" });
    }

    try {
        // 1. Fetch Part Catalog Details
        const partResult = await pool.query(
            `SELECT part_id, sku, part_name, category, stock_quantity, reorder_threshold, unit_cost, selling_price, created_at
             FROM inventory_data 
             WHERE part_id = $1;`,
            [partId]
        );

        if (partResult.rows.length === 0) {
            return res.status(404).json({ error: "Part not found in inventory." });
        }

        const part = partResult.rows[0];

        // 2. Fetch Workshop Valuation Method & Currency
        const settRes = await pool.query(
            "SELECT currency_symbol, currency_code, currency_decimals, COALESCE(valuation_method, 'fifo') AS valuation_method FROM workshop_settings WHERE location_id = NULLIF(current_setting('app.location_id', true),'')::bigint"
        );
        const settings = settRes.rows[0] || { currency_symbol: "$", currency_code: "USD", currency_decimals: 2, valuation_method: "fifo" };
        const valuationMethod = settings.valuation_method;
        const currSymbol = settings.currency_symbol || "$";
        const currDecimals = Number.isInteger(settings.currency_decimals) ? Math.max(0, Math.min(4, settings.currency_decimals)) : 2;

        // 3. Fetch All Batches for this Part
        const batchesResult = await pool.query(
            `SELECT 
                batch_id,
                batch_number,
                quantity_received,
                quantity_remaining,
                unit_cost::float AS unit_cost,
                selling_price::float AS selling_price,
                received_date,
                TO_CHAR(received_date AT TIME ZONE COALESCE((SELECT timezone FROM workshop_locations l WHERE l.location_id=inventory_batches.location_id),'UTC'),'YYYY-MM-DD') AS received_day,
                supplier_name,
                supplier_invoice,
                notes,
                created_at,
                updated_at,
                CASE 
                    WHEN quantity_remaining <= 0 THEN 'depleted'
                    WHEN quantity_remaining < quantity_received THEN 'partially_consumed'
                    ELSE 'active'
                END AS status
             FROM inventory_batches
             WHERE part_id = $1
             ORDER BY created_at DESC, batch_id DESC;`,
            [partId]
        );

        const batches = batchesResult.rows;

        // 4. Fetch Complete Price History for this Part (ordered chronologically for graphing)
        const historyResult = await pool.query(
            `SELECT 
                h.history_id,
                h.batch_id,
                h.change_type,
                h.old_unit_cost::float AS old_unit_cost,
                h.new_unit_cost::float AS new_unit_cost,
                h.old_selling_price::float AS old_selling_price,
                h.new_selling_price::float AS new_selling_price,
                h.quantity_changed,
                h.notes,
                h.recorded_at,
                b.batch_number
             FROM inventory_price_history h
             LEFT JOIN inventory_batches b ON h.batch_id = b.batch_id
             WHERE h.part_id = $1
             ORDER BY h.recorded_at ASC, h.history_id ASC;`,
            [partId]
        );

        const priceHistory = historyResult.rows;

        // 5. Build Graph Timeline Data Points
        // We will build clean sequential price points suitable for SVG line chart
        const graphTimeline = priceHistory.map((item, index) => {
            const dateObj = new Date(item.recorded_at);
            const dateLabel = dateObj.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
            const timeLabel = dateObj.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

            return {
                id: item.history_id,
                index: index + 1,
                date: item.recorded_at,
                dateLabel: `${dateLabel} ${timeLabel}`,
                shortDate: dateLabel,
                costPrice: item.new_unit_cost,
                sellingPrice: item.new_selling_price,
                profitMargin: (item.new_selling_price - item.new_unit_cost).toFixed(2),
                marginPercent: item.new_unit_cost > 0 ? (((item.new_selling_price - item.new_unit_cost) / item.new_unit_cost) * 100).toFixed(1) : "100.0",
                changeType: item.change_type,
                batchNumber: item.batch_number || "Baseline",
                notes: item.notes,
            };
        });

        // 6. Compute Batch Summary Statistics
        let totalBatchStock = 0;
        let totalValuationCost = 0;
        let activeBatchesCount = 0;

        batches.forEach((b) => {
            if (b.quantity_remaining > 0) {
                activeBatchesCount++;
                totalBatchStock += b.quantity_remaining;
                totalValuationCost += (b.quantity_remaining * b.unit_cost);
            }
        });

        const weightedAvgCost = totalBatchStock > 0 ? (totalValuationCost / totalBatchStock) : parseFloat(part.unit_cost || 0);

        // Next batch to be sold according to current valuation method (null for 'normal' catalog pricing):
        let nextBatchToSell = null;
        if (valuationMethod === "lifo") {
            nextBatchToSell = batches.find((b) => b.quantity_remaining > 0);
        } else if (valuationMethod === "fifo") {
            const activeAsc = [...batches].reverse();
            nextBatchToSell = activeAsc.find((b) => b.quantity_remaining > 0);
        }

        const nextSellingPrice = nextBatchToSell ? nextBatchToSell.selling_price : parseFloat(part.selling_price || 0);
        const nextCostPrice = nextBatchToSell ? nextBatchToSell.unit_cost : parseFloat(part.unit_cost || 0);

        res.json({
            success: true,
            data: {
                part: {
                    ...part,
                    stock_quantity: parseInt(part.stock_quantity, 10),
                    unit_cost: parseFloat(part.unit_cost || 0),
                    selling_price: parseFloat(part.selling_price || 0),
                },
                valuation_method: valuationMethod,
                currency_symbol: currSymbol,
                currency_decimals: currDecimals,
                batches,
                price_history: priceHistory,
                graph_timeline: graphTimeline,
                stats: {
                    total_stock: totalBatchStock || parseInt(part.stock_quantity, 10),
                    active_batches_count: activeBatchesCount,
                    total_batches_count: batches.length,
                    weighted_avg_cost: parseFloat(weightedAvgCost.toFixed(currDecimals)),
                    next_selling_price: parseFloat(nextSellingPrice.toFixed(currDecimals)),
                    next_cost_price: parseFloat(nextCostPrice.toFixed(currDecimals)),
                    next_batch_number: nextBatchToSell ? nextBatchToSell.batch_number : (valuationMethod === "normal" ? "Catalog Pricing" : "Standard"),
                },
            },
        });
    } catch (err) {
        console.error("Error fetching inventory part details:", err);
        res.status(500).json({ error: "Failed to fetch item details", details: err.message });
    }
});

// POST /api/inventory - Add a new part to inventory_data with initial batch (Admin only)
router.post("/", requireRole(["admin"]), async (req, res) => {
    const {
        sku,
        part_name,
        name,
        category,
        stock_quantity = 0,
        stock = 0,
        reorder_threshold = 5,
        unit_cost = 0.0,
        selling_price = 0.0,
        supplier_name,
        supplier_invoice,
    } = req.body;
    const day = readDay(req.body.received_date, "Choose the day the stock came in.");
    // "owned": the garage already had it, so it is not counted as bought.
    const owned = req.body.paid_with === "owned";
    const paidWith = owned ? { value: null } : readPaidWith(req.body.paid_with);
    if (day.error || paidWith.error) return res.status(400).json({ error: day.error || paidWith.error });

    const targetName = (part_name || name || "").trim();
    const targetSku = (sku || "").trim().toUpperCase();
    const targetCategory = (category || "General Hardware").trim();
    const parsedInitialStock = parseInt(stock_quantity !== undefined ? stock_quantity : stock, 10);
    const initialStock = Number.isNaN(parsedInitialStock) ? 0 : parsedInitialStock;
    const parsedThreshold = parseInt(reorder_threshold, 10);
    const threshold = Number.isNaN(parsedThreshold) ? 5 : Math.max(0, parsedThreshold);
    const unitCost = parseFloat(unit_cost) || 0.0;
    const sellingPrice = parseFloat(selling_price) || 0.0;

    if (!targetSku || !targetName) {
        return res.status(400).json({ error: "SKU and Part Name are required fields." });
    }

    if (initialStock < 0) {
        return res.status(400).json({ error: "Stock quantity cannot be negative." });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Check SKU uniqueness
        const checkSku = await client.query(
            "SELECT part_id FROM inventory_data WHERE UPPER(sku) = $1;",
            [targetSku]
        );
        if (checkSku.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: `Part with SKU '${targetSku}' already exists in inventory.` });
        }

        const insertQuery = `
            INSERT INTO inventory_data (
                sku,
                part_name,
                category,
                stock_quantity,
                reorder_threshold,
                unit_cost,
                selling_price
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING *;
        `;
        const result = await client.query(insertQuery, [
            targetSku,
            targetName,
            targetCategory,
            initialStock,
            threshold,
            unitCost,
            sellingPrice,
        ]);

        const newPart = result.rows[0];

        // Create initial batch if stock > 0
        let batchId = null;
        if (initialStock > 0) {
            const batchNum = `INIT-${targetSku}`.slice(0, 50);
            const bRes = await client.query(
                `INSERT INTO inventory_batches (
                    part_id,
                    batch_number,
                    quantity_received,
                    quantity_remaining,
                    unit_cost,
                    selling_price,
                    received_date,
                    notes,
                    supplier_name,
                    supplier_invoice
                )
                VALUES ($1, $2, $3, $4, $5, $6, ${RECEIVED_AT("$7", "$8")}, $9, $10, $11)
                RETURNING batch_id;`,
                [newPart.part_id, batchNum, initialStock, initialStock, unitCost, sellingPrice, day.value, req.user.location_id,
                    owned ? "Baseline stock the garage already had" : "Initial baseline catalog inventory",
                    String(supplier_name || "").trim().slice(0, 150) || null, String(supplier_invoice || "").trim().slice(0, 60) || null]
            );
            batchId = bRes.rows[0]?.batch_id;
            await recordPurchase(client, req.user, {
                amount: initialStock * unitCost, paidWith: paidWith.value, day: day.value, vendor: supplier_name, reference: supplier_invoice,
                description: `${initialStock} x ${targetName}`, source: `batch:${batchId}`,
            });
        }

        // Record Initial Price History
        await client.query(
            `INSERT INTO inventory_price_history (
                part_id,
                batch_id,
                change_type,
                old_unit_cost,
                new_unit_cost,
                old_selling_price,
                new_selling_price,
                quantity_changed,
                notes
            )
            VALUES ($1, $2, 'INITIAL', $3, $3, $4, $4, $5, 'Catalog item created');`,
            [newPart.part_id, batchId, unitCost, sellingPrice, initialStock]
        );

        // Audit Log
        await client.query(
            `INSERT INTO audit_logs (event_type, description, payload_json)
             VALUES ('PART_ALLOCATED', $1, $2);`,
            [
                `New part '${targetName}' (${targetSku}) added to inventory. Stock: ${initialStock}, Cost: $${unitCost.toFixed(2)}, Price: $${sellingPrice.toFixed(2)}`,
                JSON.stringify({ part_id: newPart.part_id, sku: targetSku, stock: initialStock, unitCost, sellingPrice }),
            ]
        );

        await client.query("COMMIT");

        // Invalidate Redis Caches
        await deleteCachePattern("garage:cache:inventory:*");

        res.status(201).json({
            success: true,
            message: `Part '${targetName}' (${targetSku}) added successfully to inventory.`,
            data: newPart,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error adding inventory part:", err);
        res.status(500).json({ error: "Database error while adding part", details: err.message });
    } finally {
        client.release();
    }
});

// PATCH /api/inventory/:id - Update part details and record price adjustments if modified (Admin only)
router.patch("/:id", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const partId = parseInt(id, 10);

    if (isNaN(partId)) {
        return res.status(400).json({ error: "Invalid part ID" });
    }

    const {
        sku,
        part_name,
        name,
        category,
        stock_quantity,
        stock,
        reorder_threshold,
        unit_cost,
        selling_price,
    } = req.body;

    const targetName = part_name || name;
    const targetStock = stock_quantity !== undefined ? stock_quantity : stock;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const curPartRes = await client.query(
            "SELECT * FROM inventory_data WHERE part_id = $1 FOR UPDATE;",
            [partId]
        );
        if (curPartRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Part not found in inventory" });
        }
        const curPart = curPartRes.rows[0];

        const query = `
            UPDATE inventory_data
            SET
                sku = COALESCE($1, sku),
                part_name = COALESCE($2, part_name),
                category = COALESCE($3, category),
                stock_quantity = COALESCE($4, stock_quantity),
                reorder_threshold = COALESCE($5, reorder_threshold),
                unit_cost = COALESCE($6, unit_cost),
                selling_price = COALESCE($7, selling_price),
                updated_at = CURRENT_TIMESTAMP
            WHERE part_id = $8
            RETURNING *;
        `;

        const newCost = unit_cost !== undefined ? parseFloat(unit_cost) : null;
        const newPrice = selling_price !== undefined ? parseFloat(selling_price) : null;
        const parsedTargetStock = targetStock !== undefined ? parseInt(targetStock, 10) : null;
        const parsedThreshold = reorder_threshold !== undefined ? parseInt(reorder_threshold, 10) : null;

        if ((parsedTargetStock !== null && (isNaN(parsedTargetStock) || parsedTargetStock < 0))
            || (parsedThreshold !== null && (isNaN(parsedThreshold) || parsedThreshold < 0))) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Stock quantity and reorder threshold must be non-negative integers." });
        }

        const result = await client.query(query, [
            sku ? sku.trim().toUpperCase() : null,
            targetName ? targetName.trim() : null,
            category ? category.trim() : null,
            parsedTargetStock,
            parsedThreshold,
            newCost,
            newPrice,
            partId,
        ]);

        let updatedPart = result.rows[0];

        // Synchronize batch stock quantities if catalog stock_quantity was modified
        if (targetStock !== undefined) {
            const oldStock = parseInt(curPart.stock_quantity, 10) || 0;
            const newStock = parsedTargetStock;
            const diff = newStock - oldStock;

            // Preserve any unbatched baseline stock before trigger recomputes SUM(quantity_remaining)
            const batchMetaRes = await client.query(
                "SELECT COUNT(*)::int AS batch_count, COALESCE(SUM(quantity_remaining), 0)::int AS batch_sum FROM inventory_batches WHERE part_id = $1;",
                [partId]
            );
            const batchCount = batchMetaRes.rows[0]?.batch_count || 0;
            if (batchCount === 0 && oldStock > 0) {
                const legacyBatchNum = `INIT-${curPart.sku || partId}`.slice(0, 50);
                await client.query(
                    `INSERT INTO inventory_batches (
                        part_id, batch_number, quantity_received, quantity_remaining,
                        unit_cost, selling_price, received_date, notes
                    )
                    VALUES ($1, $2, $3, $3, $4, $5, CURRENT_TIMESTAMP, 'Baseline catalog stock preserved before manual adjustment');`,
                    [partId, legacyBatchNum, oldStock, parseFloat(curPart.unit_cost) || 0, parseFloat(curPart.selling_price) || 0]
                );
            }

            if (diff > 0) {
                const adjBatchNum = `ADJ-${updatedPart.sku}-${Date.now().toString().slice(-6)}`.slice(0, 50);
                await client.query(
                    `INSERT INTO inventory_batches (
                        part_id,
                        batch_number,
                        quantity_received,
                        quantity_remaining,
                        unit_cost,
                        selling_price,
                        received_date,
                        notes
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, $7);`,
                    [
                        partId,
                        adjBatchNum,
                        diff,
                        diff,
                        newCost !== null ? newCost : parseFloat(curPart.unit_cost),
                        newPrice !== null ? newPrice : parseFloat(curPart.selling_price),
                        `Manual stock adjustment (+${diff} units)`,
                    ]
                );
            } else if (diff < 0) {
                // Respect active valuation_method when manually deducting from batches
                const valRes = await client.query("SELECT COALESCE(valuation_method, 'fifo') AS valuation_method FROM workshop_settings WHERE location_id = NULLIF(current_setting('app.location_id', true),'')::bigint;");
                const activeMethod = valRes.rows[0]?.valuation_method || "fifo";
                const orderSql = activeMethod === "lifo" ? "ORDER BY created_at DESC, batch_id DESC" : "ORDER BY created_at ASC, batch_id ASC";

                let toDeduct = Math.abs(diff);
                const batchesRes = await client.query(
                    `SELECT batch_id, quantity_remaining FROM inventory_batches WHERE part_id = $1 AND quantity_remaining > 0 ${orderSql} FOR UPDATE;`,
                    [partId]
                );

                for (const batch of batchesRes.rows) {
                    if (toDeduct <= 0) break;
                    const deductFromThis = Math.min(parseInt(batch.quantity_remaining, 10), toDeduct);
                    await client.query(
                        "UPDATE inventory_batches SET quantity_remaining = quantity_remaining - $1, updated_at = CURRENT_TIMESTAMP WHERE batch_id = $2;",
                        [deductFromThis, batch.batch_id]
                    );
                    toDeduct -= deductFromThis;
                }
            }

            // Fetch part with synchronized stock quantity from database trigger
            const syncRes = await client.query(
                "SELECT * FROM inventory_data WHERE part_id = $1;",
                [partId]
            );
            if (syncRes.rows.length > 0) {
                updatedPart = syncRes.rows[0];
            }
        }

        // If unit_cost or selling_price changed manually, record in price history
        const costChanged = newCost !== null && Math.abs(parseFloat(curPart.unit_cost) - newCost) > 0.001;
        const priceChanged = newPrice !== null && Math.abs(parseFloat(curPart.selling_price) - newPrice) > 0.001;

        if (costChanged || priceChanged) {
            await client.query(
                `INSERT INTO inventory_price_history (
                    part_id,
                    change_type,
                    old_unit_cost,
                    new_unit_cost,
                    old_selling_price,
                    new_selling_price,
                    notes
                )
                VALUES ($1, 'PRICE_ADJUSTMENT', $2, $3, $4, $5, 'Catalog price updated manually');`,
                [
                    partId,
                    parseFloat(curPart.unit_cost),
                    newCost !== null ? newCost : parseFloat(curPart.unit_cost),
                    parseFloat(curPart.selling_price),
                    newPrice !== null ? newPrice : parseFloat(curPart.selling_price),
                ]
            );
        }

        // Create Audit Log Entry for Part Edit atomically
        await client.query(
            `INSERT INTO audit_logs (event_type, description, payload_json)
             VALUES ('INVENTORY_UPDATE', $1, $2);`,
            [
                `Part '${updatedPart.part_name}' (${updatedPart.sku}) details updated. Selling Price: $${parseFloat(updatedPart.selling_price || 0).toFixed(2)}, Cost: $${parseFloat(updatedPart.unit_cost || 0).toFixed(2)}, Stock: ${updatedPart.stock_quantity}`,
                JSON.stringify({
                    part_id: updatedPart.part_id,
                    sku: updatedPart.sku,
                    part_name: updatedPart.part_name,
                    selling_price: updatedPart.selling_price,
                    unit_cost: updatedPart.unit_cost,
                    stock_quantity: updatedPart.stock_quantity,
                    reorder_threshold: updatedPart.reorder_threshold,
                }),
            ]
        );

        await client.query("COMMIT");

        await deleteCachePattern("garage:cache:inventory:*");

        res.json({
            success: true,
            message: "Part details updated successfully",
            data: updatedPart,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error updating inventory part:", err);
        res.status(500).json({ error: "Failed to update part", details: err.message });
    } finally {
        client.release();
    }
});

// PATCH /api/inventory/:id/restock - Restock part with distinct batch price (FIFO/LIFO Multi-Batch Support, Admin only)
router.patch("/:id/restock", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const partId = parseInt(id, 10);
    const {
        added_quantity,
        unit_cost,
        selling_price,
        batch_number,
        notes,
        supplier_name,
        supplier_invoice,
    } = req.body;
    const cleanSupplier = typeof supplier_name === "string" ? supplier_name.trim().slice(0, 150) || null : null;
    const day = readDay(req.body.received_date, "Choose the day the stock came in.");
    const paidWith = readPaidWith(req.body.paid_with);
    if (day.error || paidWith.error) return res.status(400).json({ error: day.error || paidWith.error });
    const cleanSupplierInvoice = typeof supplier_invoice === "string" ? supplier_invoice.trim().slice(0, 60) || null : null;

    if (isNaN(partId)) {
        return res.status(400).json({ error: "Invalid part ID" });
    }

    const qtyToAdd = parseInt(added_quantity, 10);
    if (isNaN(qtyToAdd) || qtyToAdd <= 0) {
        return res.status(400).json({ error: "Added quantity must be a positive integer greater than 0." });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // 1. Fetch current catalog part info
        const partRes = await client.query(
            "SELECT * FROM inventory_data WHERE part_id = $1 FOR UPDATE;",
            [partId]
        );

        if (partRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Part not found in inventory" });
        }

        const currentPart = partRes.rows[0];
        const oldCost = parseFloat(currentPart.unit_cost) || 0.0;
        const oldPrice = parseFloat(currentPart.selling_price) || 0.0;

        // Use custom batch price if provided, otherwise preserve previous price
        const batchCost = unit_cost !== undefined && unit_cost !== "" && !isNaN(parseFloat(unit_cost))
            ? parseFloat(unit_cost)
            : oldCost;

        const batchSellingPrice = selling_price !== undefined && selling_price !== "" && !isNaN(parseFloat(selling_price))
            ? parseFloat(selling_price)
            : oldPrice;

        if (batchCost < 0 || batchSellingPrice < 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Unit cost and selling price cannot be negative." });
        }

        // Preserve any legacy unbatched stock before inserting the restock batch (trigger sums all batches)
        const existingBatchCountRes = await client.query(
            "SELECT COUNT(*)::int AS batch_count FROM inventory_batches WHERE part_id = $1;",
            [partId]
        );
        const existingStock = parseInt(currentPart.stock_quantity, 10) || 0;
        if ((existingBatchCountRes.rows[0]?.batch_count || 0) === 0 && existingStock > 0) {
            const legacyBatchNum = `INIT-${currentPart.sku || partId}`.slice(0, 50);
            await client.query(
                `INSERT INTO inventory_batches (
                    part_id, batch_number, quantity_received, quantity_remaining,
                    unit_cost, selling_price, received_date, notes
                )
                VALUES ($1, $2, $3, $3, $4, $5, CURRENT_TIMESTAMP, 'Migrated initial catalog stock');`,
                [partId, legacyBatchNum, existingStock, oldCost, oldPrice]
            );
        }

        // Auto-generate batch number if none supplied (clamp to VARCHAR(50))
        const rawBatchNum = (batch_number || "").trim() || `BATCH-${currentPart.sku}-${Date.now().toString().slice(-6)}`;
        const cleanBatchNum = rawBatchNum.slice(0, 50);
        const batchNotes = (notes || "").trim() || `Restocked +${qtyToAdd} units (Cost: $${batchCost.toFixed(2)}, Price: $${batchSellingPrice.toFixed(2)})`;

        // 2. Insert new batch into inventory_batches (Preserves old price on previous batches!)
        const batchInsertQuery = `
            INSERT INTO inventory_batches (
                part_id,
                batch_number,
                quantity_received,
                quantity_remaining,
                unit_cost,
                selling_price,
                received_date,
                notes,
                supplier_name,
                supplier_invoice
            )
            VALUES ($1, $2, $3, $4, $5, $6, ${RECEIVED_AT("$10", "$11")}, $7, $8, $9)
            RETURNING *;
        `;
        const batchResult = await client.query(batchInsertQuery, [
            partId,
            cleanBatchNum,
            qtyToAdd,
            qtyToAdd,
            batchCost,
            batchSellingPrice,
            batchNotes,
            cleanSupplier,
            cleanSupplierInvoice,
            day.value,
            req.user.location_id,
        ]);
        const newBatch = batchResult.rows[0];
        await recordPurchase(client, req.user, {
            amount: qtyToAdd * batchCost, paidWith: paidWith.value, day: day.value, vendor: cleanSupplier, reference: cleanSupplierInvoice,
            description: `${qtyToAdd} x ${currentPart.part_name}`, source: `batch:${newBatch.batch_id}`,
        });

        // 3. Record in inventory_price_history for graph visualization
        await client.query(
            `INSERT INTO inventory_price_history (
                part_id,
                batch_id,
                change_type,
                old_unit_cost,
                new_unit_cost,
                old_selling_price,
                new_selling_price,
                quantity_changed,
                notes
            )
            VALUES ($1, $2, 'RESTOCK', $3, $4, $5, $6, $7, $8);`,
            [
                partId,
                newBatch.batch_id,
                oldCost,
                batchCost,
                oldPrice,
                batchSellingPrice,
                qtyToAdd,
                batchNotes,
            ]
        );

        // 4. Update catalog reference prices (stock quantity is automatically synchronized by database trigger)
        const updatePartQuery = `
            UPDATE inventory_data
            SET 
                unit_cost = $1,
                selling_price = $2,
                updated_at = CURRENT_TIMESTAMP
            WHERE part_id = $3
            RETURNING *;
        `;
        const updatedPartRes = await client.query(updatePartQuery, [
            batchCost,
            batchSellingPrice,
            partId,
        ]);
        const updatedPart = updatedPartRes.rows[0];

        // 5. Audit Log
        await client.query(
            `INSERT INTO audit_logs (event_type, description, payload_json)
             VALUES ('PART_ALLOCATED', $1, $2);`,
            [
                `Restocked ${qtyToAdd} units of '${updatedPart.part_name}' (${updatedPart.sku}) under batch [${cleanBatchNum}]. Cost: $${batchCost.toFixed(2)}, Selling Price: $${batchSellingPrice.toFixed(2)}. Total stock: ${updatedPart.stock_quantity}`,
                JSON.stringify({
                    part_id: updatedPart.part_id,
                    sku: updatedPart.sku,
                    batch_id: newBatch.batch_id,
                    batch_number: cleanBatchNum,
                    added_quantity: qtyToAdd,
                    new_stock: updatedPart.stock_quantity,
                    batch_unit_cost: batchCost,
                    batch_selling_price: batchSellingPrice,
                }),
            ]
        );

        await client.query("COMMIT");

        // Clear Redis cache
        await deleteCachePattern("garage:cache:inventory:*");

        res.json({
            success: true,
            message: `Restocked ${qtyToAdd} units of [${updatedPart.sku}] ${updatedPart.part_name} under batch ${cleanBatchNum}. Total in stock: ${updatedPart.stock_quantity}`,
            data: updatedPart,
            batch: newBatch,
        });
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Error restocking inventory part:", err);
        res.status(500).json({ error: "Failed to restock part in database", details: err.message });
    } finally {
        client.release();
    }
});

// DELETE /api/inventory/:id - Delete a part from inventory
// PATCH /api/inventory/batches/:batchId - Correct a delivery: how many came in,
// what they cost, when and from whom. Jobs that already used it, and the money
// entry made for it, follow the correction.
router.patch("/batches/:batchId", requireRole(["admin"]), async (req, res) => {
    const batchId = parseInt(req.params.batchId, 10);
    if (!Number.isInteger(batchId)) return res.status(400).json({ error: "Invalid batch." });
    const { quantity_received: typedQty, supplier_name: supplier, supplier_invoice: bill } = req.body || {};
    const cost = readCost(req.body?.unit_cost), day = readDay(req.body?.received_date, "Choose the day the stock came in.");
    if (cost.error || day.error) return res.status(400).json({ error: cost.error || day.error });
    if (!cost.skip && cost.value === null) return res.status(400).json({ error: "Enter what one cost." });
    const quantity = typedQty === undefined ? null : Number(typedQty);
    if (quantity !== null && !(Number.isInteger(quantity) && quantity > 0)) return res.status(400).json({ error: "The quantity must be a whole number above zero." });
    const clean = (v, max) => (v === undefined ? null : String(v || "").trim().slice(0, max));

    const client = await pool.connect();
    const refuse = async (status, error) => { await client.query("ROLLBACK"); return res.status(status).json({ error }); };
    try {
        await client.query("BEGIN");
        const old = (await client.query("SELECT * FROM inventory_batches WHERE batch_id = $1 FOR UPDATE;", [batchId])).rows[0];
        if (!old) return await refuse(404, "That delivery was not found.");
        const change = quantity === null ? 0 : quantity - old.quantity_received;
        if (old.quantity_remaining + change < 0) return await refuse(400, `${old.quantity_received - old.quantity_remaining} of these have already been used, so it cannot be less than that.`);
        const saved = (await client.query(
            `UPDATE inventory_batches SET quantity_received = quantity_received + $2, quantity_remaining = quantity_remaining + $2, unit_cost = COALESCE($3, unit_cost),
                 received_date = CASE WHEN $4::date IS NULL THEN received_date ELSE ${RECEIVED_AT("$4", "$5")} END,
                 supplier_name = CASE WHEN $6::text IS NULL THEN supplier_name ELSE NULLIF($6, '') END,
                 supplier_invoice = CASE WHEN $7::text IS NULL THEN supplier_invoice ELSE NULLIF($7, '') END, updated_at = CURRENT_TIMESTAMP
             WHERE batch_id = $1 RETURNING *;`,
            [batchId, change, cost.value ?? null, day.value, old.location_id, clean(supplier, 150), clean(bill, 60)]
        )).rows[0];
        if (Number(saved.unit_cost) !== Number(old.unit_cost)) {
            await client.query("UPDATE work_order_item_allocations SET unit_cost = $2 WHERE batch_id = $1;", [batchId, saved.unit_cost]);
            await client.query("UPDATE inventory_price_history SET new_unit_cost = $2 WHERE batch_id = $1 AND change_type IN ('INITIAL','RESTOCK');", [batchId, saved.unit_cost]);
            await client.query("UPDATE inventory_data SET unit_cost = $2 WHERE part_id = $1 AND unit_cost = $3;", [old.part_id, saved.unit_cost, old.unit_cost]);
        }
        await client.query(
            `UPDATE expenses SET amount = $2, expense_date = COALESCE($3::date, expense_date), vendor = $4, reference = $5, updated_at = CURRENT_TIMESTAMP
             WHERE source = $1 AND $2::numeric > 0;`,
            [`batch:${batchId}`, saved.quantity_received * Number(saved.unit_cost), day.value, saved.supplier_name, saved.supplier_invoice]
        );
        await client.query("INSERT INTO audit_logs (event_type, description, payload_json) VALUES ('STOCK_CORRECTED', $1, $2);", [
            `Delivery ${saved.batch_number} corrected: ${saved.quantity_received} at ${saved.unit_cost}.`,
            JSON.stringify({ batch_id: batchId, user_id: req.user.user_id, before: { quantity: old.quantity_received, cost: old.unit_cost }, after: { quantity: saved.quantity_received, cost: saved.unit_cost } }),
        ]);
        await client.query("COMMIT");
        await Promise.all(["inventory:*", "workorder*"].map((k) => deleteCachePattern(`garage:cache:${k}`)));
        return res.json({ success: true, batch: saved });
    } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("Error correcting a delivery:", err);
        return res.status(500).json({ error: "The delivery could not be corrected." });
    } finally {
        client.release();
    }
});

router.delete("/:id", requireRole(["admin"]), async (req, res) => {
    const { id } = req.params;
    const partId = parseInt(id, 10);

    if (isNaN(partId)) {
        return res.status(400).json({ error: "Invalid part ID" });
    }

    try {
        const result = await pool.query(
            "DELETE FROM inventory_data WHERE part_id = $1 RETURNING part_id, sku, part_name;",
            [partId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Part not found in inventory" });
        }

        const deleted = result.rows[0];

        // Audit Log
        await pool.query(
            `INSERT INTO audit_logs (event_type, description, payload_json)
             VALUES ('STATUS_CHANGE', $1, $2);`,
            [
                `Part '${deleted.part_name}' (${deleted.sku}) removed from inventory`,
                JSON.stringify({ deleted_part_id: deleted.part_id, sku: deleted.sku }),
            ]
        );

        await deleteCachePattern("garage:cache:inventory:*");

        res.json({
            success: true,
            message: `Part '${deleted.part_name}' (${deleted.sku}) deleted successfully`,
            deletedPart: deleted,
        });
    } catch (err) {
        if (err.code === "23503") {
            return res.status(409).json({
                error: "Cannot delete this part because it is referenced in existing work orders or service records. Consider adjusting its stock to 0 instead.",
                code: "FOREIGN_KEY_VIOLATION",
            });
        }
        console.error("Error deleting inventory part:", err);
        res.status(500).json({ error: "Failed to delete part from database", details: err.message });
    }
});

export default router;
