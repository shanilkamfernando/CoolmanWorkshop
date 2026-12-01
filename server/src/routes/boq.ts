import { Router, Request, Response } from "express";
import { Pool } from "pg";
import { authenticateToken } from "./auth";

const router = Router();
interface AuthRequest extends Request {
  user?: {
    id: number;
    username: string;
    role: string;
    permissions: { portals: string[] };
  };
}

const getPool = (req: Request): Pool => req.app.locals.pool;

// Reads the project from the X-Purchasing-Project-Id header (writes) or the
// project_id query string (reads) and confirms it belongs to the customer.
const getProjectId = async (
  pool: Pool,
  req: Request,
  customerId: string | number,
): Promise<number | null> => {
  const id = Number(
    req.header("X-Purchasing-Project-Id") ?? req.query.project_id,
  );
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const r = await pool.query(
    "SELECT 1 FROM purchasing_customer_projects WHERE id = $1 AND customer_id = $2",
    [id, customerId],
  );
  return r.rows.length ? id : null;
};

// Attribute BOQ and entry changes to the project currently open in Purchasing.
// Recording runs after a successful response and never changes the existing write.
router.use(async (req: AuthRequest, res: Response, next) => {
  const projectId = Number(req.header("X-Purchasing-Project-Id"));
  if (
    !["POST", "PUT", "DELETE"].includes(req.method) ||
    !Number.isSafeInteger(projectId) ||
    projectId <= 0
  ) {
    next();
    return;
  }

  const pool = getPool(req);

  try {
    const project = await pool.query(
      "SELECT customer_id FROM purchasing_customer_projects WHERE id = $1",
      [projectId],
    );
    if (!project.rows.length) {
      next();
      return;
    }

    const customerId = project.rows[0].customer_id;
    const entryCustomer = req.path.match(/^\/boq\/customer\/(\d+)\/entries/);
    if (entryCustomer && Number(entryCustomer[1]) !== Number(customerId)) {
      next();
      return;
    }

    if (
      req.path === "/boq" &&
      req.body?.customer_id &&
      Number(req.body.customer_id) !== Number(customerId)
    ) {
      next();
      return;
    }

    if (/^\/boq\/\d+$/.test(req.path)) {
      const item = await pool.query(
        "SELECT customer_id FROM boq_items WHERE id = $1",
        [req.path.split("/")[2]],
      );
      if (
        !item.rows.length ||
        Number(item.rows[0].customer_id) !== Number(customerId)
      ) {
        next();
        return;
      }
    }

    // Save the activity before returning success, so list badges are current
    // even when the user navigates back immediately after the request.
    const sendJson = res.json.bind(res);
    res.json = ((body: any) => {
      if (
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        body?.success === true
      ) {
        void pool
          .query(
            `INSERT INTO purchasing_project_activity
           (customer_id, project_id, actor_user_id, activity_type)
           VALUES ($1, $2, $3, $4)`,
            [customerId, projectId, req.user?.id, `${req.method} ${req.path}`],
          )
          .catch((error) =>
            console.error("Purchasing activity record failed:", error),
          )
          .finally(() => sendJson(body));
        return res;
      }

      return sendJson(body);
    }) as typeof res.json;
  } catch (error) {
    console.error("Purchasing activity lookup failed:", error);
  }

  next();
});

// ============================================================
// GET BOQ items (per customer + project)
// ============================================================
router.get(
  "/boq",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);
    const { customer_id } = req.query;
    try {
      const projectId = customer_id
        ? await getProjectId(pool, req, String(customer_id))
        : null;
      if (!projectId) {
        res.status(400).json({
          success: false,
          error: "customer_id and a valid project_id are required",
        });
        return;
      }
      const result = await pool.query(
        `SELECT b.*,
       b.available_quantity - COALESCE(
         SUM(
           CASE
             WHEN cpe.approved = TRUE THEN COALESCE(
               NULLIF(cpe.approved_quantity::text, '')::numeric,
               NULLIF(cpe.required_quantity::text, '')::numeric, 0)
             ELSE COALESCE(NULLIF(cpe.required_quantity::text, '')::numeric, 0)
           END
         ) FILTER (WHERE cpe.entry_type = 'boq'),
       0) AS remaining_quantity
     FROM boq_items b
     LEFT JOIN customer_purchasing_entries cpe ON cpe.boq_item_id = b.id
     WHERE b.customer_id = $1 AND b.project_id = $2
     GROUP BY b.id
     ORDER BY b.item_name ASC, b.specification ASC`,
        [customer_id, projectId],
      );
      res.json({ success: true, items: result.rows });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, error: "Failed to fetch BOQ items" });
    }
  },
);

// ============================================================
// POST create BOQ item
// ============================================================
router.post(
  "/boq",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);
    if (!["admin", "data_entry"].includes(req.user?.role || "")) {
      res.status(403).json({
        success: false,
        error: "Only admin or data entry can add BOQ items",
      });
      return;
    }
    const {
      customer_id,
      item_name,
      specification,
      part_number,
      boq_quantity,
      available_quantity,
    } = req.body;

    if (!item_name?.trim()) {
      res.status(400).json({ success: false, error: "Item name is required" });
      return;
    }

    if (!customer_id) {
      res.status(400).json({ success: false, error: "Customer is required" });
      return;
    }

    try {
      const projectId = await getProjectId(pool, req, customer_id);
      if (!projectId) {
        res
          .status(400)
          .json({ success: false, error: "A valid project is required" });
        return;
      }

      const lockCheck = await pool.query(
        `SELECT EXISTS (
           SELECT 1 FROM boq_items
           WHERE customer_id = $1 AND project_id = $2 AND boq_locked = TRUE
         ) AS locked`,
        [customer_id, projectId],
      );

      if (lockCheck.rows[0].locked) {
        res.status(409).json({
          success: false,
          error: "BOQ Master is already completed and locked",
        });
        return;
      }

      const result = await pool.query(
        `INSERT INTO boq_items
          (customer_id, project_id, item_name, specification, part_number, boq_quantity, available_quantity, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [
          customer_id,
          projectId,
          item_name.trim(),
          specification || null,
          part_number || null,
          boq_quantity || 0,
          available_quantity || 0,
          req.user?.username || "Unknown",
        ],
      );

      res.status(201).json({ success: true, item: result.rows[0] });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, error: "Failed to create BOQ item" });
    }
  },
);

// ============================================================
// PUT update BOQ item (admin only)
// ============================================================
router.put(
  "/boq/:id",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);

    if (req.user?.role !== "admin") {
      res
        .status(403)
        .json({ success: false, error: "Only admins can edit BOQ items" });
      return;
    }

    const { id } = req.params;

    const {
      item_name,
      specification,
      part_number,
      boq_quantity,
      available_quantity,
    } = req.body;

    const lockCheck = await pool.query(
      `SELECT boq_locked
   FROM boq_items
   WHERE id = $1`,
      [id],
    );

    if (lockCheck.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: "BOQ item not found",
      });
      return;
    }

    if (lockCheck.rows[0].boq_locked) {
      res.status(409).json({
        success: false,
        error: "BOQ Master is completed and locked",
      });
      return;
    }

    try {
      const result = await pool.query(
        `UPDATE boq_items SET
          item_name = $1, specification = $2, part_number = $3,
          boq_quantity = $4, available_quantity = $5, updated_at = NOW()
         WHERE id = $6 RETURNING *`,
        [
          item_name,
          specification || null,
          part_number || null,
          boq_quantity || 0,
          available_quantity || 0,
          id,
        ],
      );

      res.json({ success: true, item: result.rows[0] });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, error: "Failed to update BOQ item" });
    }
  },
);

// ============================================================
// DELETE BOQ item (admin only). Keep purchasing history intact.
// ============================================================
router.delete(
  "/boq/:itemId",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    if (req.user?.role !== "admin") {
      res.status(403).json({ success: false, error: "Admin only" });
      return;
    }

    const pool = getPool(req);

    try {
      const linked = await pool.query(
        "SELECT 1 FROM customer_purchasing_entries WHERE boq_item_id = $1 LIMIT 1",
        [req.params.itemId],
      );

      if (linked.rows.length) {
        res.status(409).json({
          success: false,
          error:
            "This BOQ product is used by a purchasing entry and cannot be deleted",
        });
        return;
      }

      const result = await pool.query(
        "DELETE FROM boq_items WHERE id = $1 RETURNING id",
        [req.params.itemId],
      );

      if (!result.rowCount) {
        res.status(404).json({ success: false, error: "BOQ item not found" });
        return;
      }

      res.json({ success: true });
    } catch (error: any) {
      res.status(error?.code === "23503" ? 409 : 500).json({
        success: false,
        error:
          error?.code === "23503"
            ? "This BOQ product is in use and cannot be deleted"
            : "Failed to delete BOQ item",
      });
    }
  },
);

// ============================================================
// GET entries (per customer + project)
// ============================================================
router.get(
  "/boq/customer/:customerId/entries",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);

    try {
      const projectId = await getProjectId(pool, req, req.params.customerId);
      if (!projectId) {
        res
          .status(400)
          .json({ success: false, error: "A valid project is required" });
        return;
      }

      const result = await pool.query(
        `SELECT cpe.*,
       COALESCE(cpe.specification, b.specification) AS specification,
       COALESCE(cpe.part_number, b.part_number) AS part_number,
       b.boq_quantity,
       b.available_quantity as boq_available
       FROM customer_purchasing_entries cpe
       LEFT JOIN boq_items b ON b.id = cpe.boq_item_id
       WHERE cpe.customer_id = $1 AND cpe.project_id = $2
       ORDER BY cpe.created_at ASC`,
        [req.params.customerId, projectId],
      );

      res.json({ success: true, entries: result.rows });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error?.message });
    }
  },
);

// ============================================================
// POST create entry (per customer + project)
// ============================================================
router.post(
  "/boq/customer/:customerId/entries",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);
    const { customerId } = req.params;

    const {
      boq_item_id,
      product,
      specification,
      part_number,
      required_quantity,
      required_date,
      description,
    } = req.body;

    if (!product?.trim()) {
      res.status(400).json({ success: false, error: "Product is required" });
      return;
    }

    try {
      const projectId = await getProjectId(pool, req, customerId);
      if (!projectId) {
        res
          .status(400)
          .json({ success: false, error: "A valid project is required" });
        return;
      }

      // BOQ Master must be completed for THIS project
      const boqStatus = await pool.query(
        `SELECT COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE boq_locked = TRUE)::int AS locked
   FROM boq_items
   WHERE customer_id = $1 AND project_id = $2`,
        [customerId, projectId],
      );
      const total = boqStatus.rows[0].total;
      const locked = boqStatus.rows[0].locked;
      if (total === 0 || locked !== total) {
        res.status(409).json({
          success: false,
          error:
            "BOQ Master must be completed before adding purchasing entries",
        });
        return;
      }

      let available_quantity = null;
      let shortage_quantity = 0;
      let fulfilledQuantity = parseFloat(required_quantity) || 0;
      let boqPartNumber: string | null = null;

      // The server decides the type: an entry linked to a BOQ item of this
      // project is a BOQ entry. Anything else automatically goes to
      // "not in BOQ".
      let entryType: "boq" | "non_boq" = "non_boq";

      if (boq_item_id) {
        const boqResult = await pool.query(
          `SELECT b.available_quantity, b.part_number,
                COALESCE(
  SUM(
    CASE
      WHEN cpe.approved = TRUE
        THEN COALESCE(
  NULLIF(cpe.approved_quantity::text, '')::numeric,
  NULLIF(cpe.required_quantity::text, '')::numeric,
  0
)
ELSE COALESCE(
  NULLIF(cpe.required_quantity::text, '')::numeric,
  0
)
    END
  ),
  0
) AS total_requested
           FROM boq_items b
           LEFT JOIN customer_purchasing_entries cpe ON cpe.boq_item_id = b.id AND cpe.entry_type = 'boq'
           WHERE b.id = $1 AND b.project_id = $2
           GROUP BY b.id, b.available_quantity, b.part_number`,
          [boq_item_id, projectId],
        );

        if (boqResult.rows.length === 0) {
          res.status(400).json({
            success: false,
            error: "BOQ item not found in this project",
          });
          return;
        }

        entryType = "boq";
        const {
          available_quantity: boq_avail,
          total_requested,
          part_number: boqPn,
        } = boqResult.rows[0];

        boqPartNumber = boqPn;

        const remaining =
          parseFloat(boq_avail) - parseFloat(total_requested || "0");
        const actualAvailable = Math.max(remaining, 0);
        available_quantity = actualAvailable;
        const req_qty = Math.max(parseFloat(required_quantity) || 0, 0);
        shortage_quantity = Math.max(req_qty - actualAvailable, 0);
        fulfilledQuantity = Math.min(req_qty, actualAvailable);
      }

      const result = await pool.query(
        `INSERT INTO customer_purchasing_entries
    (customer_id, entry_type, boq_item_id, product, specification, part_number, available_quantity, required_quantity, shortage_quantity, required_date, description, requested_by, project_id)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [
          customerId,
          entryType,
          boq_item_id || null,
          product.trim(),
          specification || null,
          part_number || null,
          available_quantity,
          fulfilledQuantity,
          0, // shortage no longer tracked on the BOQ row itself
          required_date || null,
          description || "",
          req.user?.username,
          projectId,
        ],
      );

      // Uncovered quantity is genuinely a "not in BOQ" purchase — it has to
      // be sourced outside stock, so it becomes its own row in that table
      // instead of a synthetic sub-row under the BOQ entry.
      if (entryType === "boq" && shortage_quantity > 0) {
        await pool.query(
          `INSERT INTO customer_purchasing_entries
      (customer_id, entry_type, boq_item_id, product, specification, part_number, required_quantity, required_date, description, requested_by, project_id)
     VALUES ($1,'non_boq',NULL,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            customerId,
            product.trim(),
            specification || null,
            part_number || boqPartNumber || null,
            shortage_quantity,
            required_date || null,
            description
              ? `${description} — Shortage from BOQ stock`
              : "Shortage from BOQ stock",
            req.user?.username,
            projectId,
          ],
        );
      }

      res.status(201).json({ success: true, entry: result.rows[0] });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error?.message });
    }
  },
);

// ============================================================
// PUT update entry stage (order / approve / po / invoice / driver / site)
// ============================================================
router.put(
  "/boq/customer/:customerId/entries/:entryId/:action",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const { entryId, action } = req.params;
    const pool = getPool(req);
    const username = req.user?.username || "Unknown";
    const role = req.user?.role || "";
    try {
      let result;
      if (action === "order") {
        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET order_form_no = $1, order_notes = $2,
               order_saved_at = NOW(), order_saved_by = $3
           WHERE id = $4 RETURNING *`,
          [
            req.body.order_form_no || null,
            req.body.order_notes || null,
            username,
            entryId,
          ],
        );
      } else if (action === "approve") {
        if (!["admin", "office_admin"].includes(role)) {
          res.status(403).json({
            success: false,
            error: "Only admin/office_admin can approve",
          });
          return;
        }

        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET approved = TRUE, approved_by = $1, approved_at = NOW(),
               approved_quantity = $2, remark = $3
           WHERE id = $4 RETURNING *`,
          [
            username,
            req.body.approved_quantity ?? null,
            req.body.remark?.trim() || null,
            entryId,
          ],
        );
      } else if (action === "po") {
        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET po_no = $1, po_notes = $2, po_saved_at = NOW(), po_saved_by = $3
           WHERE id = $4 RETURNING *`,
          [
            req.body.po_no || null,
            String(req.body.po_notes ?? "").trim() || null,
            username,
            entryId,
          ],
        );
      } else if (action === "invoice") {
        // Invoice amount is optional, but if given it must be a valid number >= 0.
        const rawAmount = req.body.invoice_amount;
        let invoiceAmount: number | null = null;
        if (
          rawAmount !== undefined &&
          rawAmount !== null &&
          String(rawAmount).trim() !== ""
        ) {
          invoiceAmount = Number(rawAmount);
          if (!Number.isFinite(invoiceAmount) || invoiceAmount < 0) {
            res.status(400).json({
              success: false,
              error: "Invoice amount must be a number of 0 or more",
            });
            return;
          }
        }
        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET invoice_no = $1, invoice_amount = $2,
               invoice_saved_at = NOW(), invoice_saved_by = $3
           WHERE id = $4 RETURNING *`,
          [req.body.invoice_no || null, invoiceAmount, username, entryId],
        );
      } else if (action === "driver") {
        // Delivered 1: receiving goods in stores. Only stores/office/admin roles may save.
        if (!["stores", "office", "office_admin", "admin"].includes(role)) {
          res
            .status(403)
            .json({ success: false, error: "Not permitted to save delivery" });
          return;
        }
        const receivedInStores = req.body.received_in_stores === true;
        const deliveredLocation = String(
          req.body.delivered_location ?? "",
        ).trim();
        if (!deliveredLocation) {
          res
            .status(400)
            .json({ success: false, error: "Delivered location is required" });
          return;
        }
        // Once Delivered 2 is recorded, stores receipt must not be reverted.
        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET purchase_date = $1, drivers_name = $2, vehicle_no = $3,
               received = $4, delivery_notes = $5,
               delivered_location = $6, received_in_stores = $7,
               driver_saved_at = NOW(), driver_saved_by = $8
           WHERE id = $9 AND customer_id = $10 AND site_saved_at IS NULL
           RETURNING *`,
          [
            req.body.purchase_date || null,
            req.body.drivers_name || null,
            req.body.vehicle_no || null,
            req.body.received || null,
            req.body.delivery_notes || null,
            deliveredLocation,
            receivedInStores,
            username,
            entryId,
            req.params.customerId,
          ],
        );
      } else if (action === "site") {
        if (!["stores", "office", "office_admin", "admin"].includes(role)) {
          res.status(403).json({
            success: false,
            error: "Not permitted to save site delivery",
          });
          return;
        }
        const deliveryNumber = String(req.body.delivery_number ?? "").trim();
        const deliveredSite = String(req.body.delivered_site ?? "").trim();
        if (!deliveryNumber || !deliveredSite) {
          res.status(400).json({
            success: false,
            error: "Delivery number and delivered site are required",
          });
          return;
        }
        // Enforce the prerequisite on the server, not only in the UI.
        result = await pool.query(
          `UPDATE customer_purchasing_entries
           SET delivery_number = $1, delivered_site = $2,
               site_saved_at = NOW(), site_saved_by = $3
           WHERE id = $4 AND customer_id = $5
             AND received_in_stores = TRUE AND driver_saved_at IS NOT NULL
             AND site_saved_at IS NULL
           RETURNING *`,
          [
            deliveryNumber,
            deliveredSite,
            username,
            entryId,
            req.params.customerId,
          ],
        );
      } else {
        res.status(400).json({ success: false, error: "Invalid action" });
        return;
      }

      if (!result?.rows?.length) {
        res.status(409).json({
          success: false,
          error:
            "Entry not found, stage locked, or Delivered 1 stores receipt not confirmed",
        });
        return;
      }
      res.json({ success: true, entry: result.rows[0] });
    } catch (error: any) {
      console.error(
        "Update customer entry stage error:",
        error?.message || error,
      );
      res
        .status(500)
        .json({ success: false, error: error?.message || "Failed to update" });
    }
  },
);

// ============================================================
// DELETE customer entry (admin only)
// ============================================================
router.delete(
  "/boq/customer/:customerId/entries/:entryId",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    if (req.user?.role !== "admin") {
      res.status(403).json({ success: false, error: "Admin only" });
      return;
    }
    const pool = getPool(req);
    try {
      await pool.query("DELETE FROM customer_purchasing_entries WHERE id=$1", [
        req.params.entryId,
      ]);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error?.message });
    }
  },
);

// ============================================================
// COMPLETE / LOCK BOQ MASTER FOR A CUSTOMER'S PROJECT
// ============================================================
router.put(
  "/boq/customer/:customerId/complete",
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const pool = getPool(req);
    const { customerId } = req.params;

    // Only admin/data-entry can complete the BOQ
    if (!["admin", "data_entry"].includes(req.user?.role || "")) {
      res.status(403).json({
        success: false,
        error: "Only admin or data entry can complete the BOQ",
      });
      return;
    }

    try {
      const projectId = await getProjectId(pool, req, customerId);
      if (!projectId) {
        res
          .status(400)
          .json({ success: false, error: "A valid project is required" });
        return;
      }

      // Make sure this project has at least one BOQ item
      const checkResult = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM boq_items
         WHERE customer_id = $1 AND project_id = $2`,
        [customerId, projectId],
      );

      if (checkResult.rows[0].count === 0) {
        res.status(400).json({
          success: false,
          error: "Cannot complete BOQ because no BOQ items exist",
        });
        return;
      }

      // Lock only this project's BOQ items
      const result = await pool.query(
        `UPDATE boq_items
         SET boq_locked = TRUE,
             updated_at = NOW()
         WHERE customer_id = $1 AND project_id = $2
         RETURNING *`,
        [customerId, projectId],
      );

      res.json({
        success: true,
        message: "BOQ Master completed and locked successfully",
        items: result.rows,
      });
    } catch (error: any) {
      console.error("Complete BOQ error:", error?.message || error);

      res.status(500).json({
        success: false,
        error: error?.message || "Failed to complete BOQ Master",
      });
    }
  },
);

export default router;
