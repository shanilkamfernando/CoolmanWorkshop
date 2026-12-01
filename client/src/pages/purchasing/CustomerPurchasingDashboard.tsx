import React, { useState, useEffect } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import axios from "axios";
import "../customers/ProjectDashboard.css";
import { API_BASE } from "../../config";
import AppHeader from "../../components/AppHeader";

interface BOQItem {
  id: number;
  item_name: string;
  specification: string;
  part_number: string;
  remaining_quantity: number;
  available_quantity: number;
  boq_quantity: number;
  boq_locked: boolean;
}
interface Entry {
  remark: string;
  id: number;
  entry_type: string;
  product: string;
  available_quantity: number;
  required_quantity: number;
  shortage_quantity: number;
  required_date: string;
  description: string;
  requested_by: string;
  boq_item_id: number;
  specification: string;
  part_number: string;
  created_at: string;
  // ── stage fields ──
  order_form_no: string;
  order_notes: string;
  order_saved_at: string;
  order_saved_by: string;
  approved: boolean;
  approved_at: string;
  approved_by: string;
  approved_quantity: string;
  po_no: string;
  po_notes: string | null;
  po_saved_at: string;
  po_saved_by: string;
  invoice_no: string;
  invoice_amount: string | null;
  invoice_saved_at: string;
  invoice_saved_by: string;
  purchase_date: string;
  drivers_name: string;
  vehicle_no: string;
  received: string;
  delivery_notes: string;
  driver_saved_at: string;
  driver_saved_by: string;
  delivered_location: string | null;
  received_in_stores: boolean;
  delivery_number: string | null;
  delivered_site: string | null;
  site_saved_at: string | null;
  site_saved_by: string | null;
}

interface SummaryRow {
  key: string;
  spec: string;
  partNo: string;
  boqQty: number | null;
  actualQty: number;
  price: number;
  entries: number;
  pending: number;
  descs: Set<string>;
}

interface SummaryGroup {
  key: string;
  name: string;
  rows: SummaryRow[];
}

const SUMMARY_SHORTAGE_MARK = "Shortage from BOQ stock";

const normSummary = (s: string | null | undefined) =>
  (s ?? "").trim().toLowerCase();

const numSummary = (v: any) => {
  const n = parseFloat(String(v ?? ""));
  return isNaN(n) ? 0 : n;
};

const fmtSummaryQty = (n: number) => String(Number(n.toFixed(2)));

const fmtSummaryMoney = (n: number) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const summaryEntryQty = (e: Entry) =>
  e.approved && String(e.approved_quantity ?? "").trim() !== ""
    ? numSummary(e.approved_quantity)
    : numSummary(e.required_quantity);

const summaryHasInvoice = (e: Entry) =>
  e.invoice_amount !== null &&
  e.invoice_amount !== undefined &&
  String(e.invoice_amount).trim() !== "";

const cleanSummaryDesc = (d: string | null | undefined) =>
  (d || "").replace(/\s*—?\s*Shortage from BOQ stock\s*$/i, "").trim();

const newSummaryRow = (
  key: string,
  spec: string,
  partNo: string,
  boqQty: number | null,
): SummaryRow => ({
  key,
  spec,
  partNo,
  boqQty,
  actualQty: 0,
  price: 0,
  entries: 0,
  pending: 0,
  descs: new Set<string>(),
});

const applySummaryEntry = (row: SummaryRow, e: Entry) => {
  row.actualQty += summaryEntryQty(e);
  row.entries += 1;
  if (summaryHasInvoice(e)) row.price += numSummary(e.invoice_amount);
  else row.pending += 1;
  const d = cleanSummaryDesc(e.description);
  if (d) row.descs.add(d);
  if (!row.partNo && e.part_number) row.partNo = e.part_number;
};

const buildItemSummary = (items: BOQItem[], entriesList: Entry[]) => {
  const boqGroups = new Map<string, SummaryGroup>();
  const rowByItemId = new Map<number, SummaryRow>();

  [...items]
    .sort(
      (a, b) =>
        a.item_name.localeCompare(b.item_name) ||
        (a.specification || "").localeCompare(b.specification || ""),
    )
    .forEach((item) => {
      const k = normSummary(item.item_name);
      let g = boqGroups.get(k);
      if (!g) {
        g = { key: k, name: item.item_name.trim(), rows: [] };
        boqGroups.set(k, g);
      }
      const boq =
        numSummary(item.boq_quantity) > 0
          ? numSummary(item.boq_quantity)
          : numSummary(item.available_quantity);
      const row = newSummaryRow(
        `b${item.id}`,
        item.specification || "",
        item.part_number || "",
        boq,
      );
      g.rows.push(row);
      rowByItemId.set(item.id, row);
    });

  const otherGroups = new Map<string, SummaryGroup>();

  entriesList.forEach((e) => {
    let row: SummaryRow | undefined;

    if (e.boq_item_id != null) row = rowByItemId.get(e.boq_item_id);

    if (
      !row &&
      e.entry_type === "non_boq" &&
      (e.description || "").includes(SUMMARY_SHORTAGE_MARK)
    ) {
      const g = boqGroups.get(normSummary(e.product));
      if (g) {
        row =
          g.rows.find(
            (r) => normSummary(r.spec) === normSummary(e.specification),
          ) ?? g.rows[0];
      }
    }

    if (!row) {
      const k = normSummary(e.product);
      let g = otherGroups.get(k);
      if (!g) {
        g = { key: k, name: e.product.trim(), rows: [] };
        otherGroups.set(k, g);
      }
      const rk = `o${normSummary(e.specification)}`;
      let r = g.rows.find((x) => x.key === rk);
      if (!r) {
        r = newSummaryRow(rk, e.specification || "", e.part_number || "", null);
        g.rows.push(r);
      }
      row = r;
    }

    applySummaryEntry(row, e);
  });

  const sortByName = (a: SummaryGroup, b: SummaryGroup) =>
    a.name.localeCompare(b.name);

  return {
    boq: Array.from(boqGroups.values()).sort(sortByName),
    other: Array.from(otherGroups.values()).sort(sortByName),
  };
};

const summaryGroupTotals = (g: SummaryGroup) => ({
  boqQty: g.rows.every((r) => r.boqQty !== null)
    ? g.rows.reduce((s, r) => s + (r.boqQty || 0), 0)
    : null,
  actualQty: g.rows.reduce((s, r) => s + r.actualQty, 0),
  price: g.rows.reduce((s, r) => s + r.price, 0),
  entries: g.rows.reduce((s, r) => s + r.entries, 0),
  pending: g.rows.reduce((s, r) => s + r.pending, 0),
});

const summarySectionTotals = (groups: SummaryGroup[]) =>
  groups.reduce(
    (acc, g) => {
      const t = summaryGroupTotals(g);
      return {
        price: acc.price + t.price,
        pending: acc.pending + t.pending,
        over: acc.over + (t.boqQty !== null && t.actualQty > t.boqQty ? 1 : 0),
      };
    },
    { price: 0, pending: 0, over: 0 },
  );

// Delivered entries (final stage) sink to the bottom of the sheet.
// Set to false if you want them to stay in their normal position.
const SINK_DELIVERED_TO_BOTTOM = true;

const BOQ_TEXT_COLOR = "#111827"; // items in the BOQ = black
const NON_BOQ_TEXT_COLOR = "#dc2626"; // items not in the BOQ = red

const fmtDate = (d: string) => {
  if (!d) return "—";
  const [y, m, day] = d.split("T")[0].split("-");
  return `${day}/${m}/${y}`;
};

// Strip trailing .00 / .50 → 5, 5.5 etc. Returns "—" for null/empty.
const fmtQty = (q: any) => {
  if (q === null || q === undefined || q === "") return "—";
  const n = parseFloat(String(q));
  if (isNaN(n)) return "—";
  return String(n); // parseFloat drops trailing zeros: 5.00 → 5, 5.50 → 5.5
};

// 1,500.00 style amount. Returns "—" for null/empty.
const fmtMoney = (v: any) => {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  if (isNaN(n)) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const fmtDT = (dt: string) => {
  if (!dt) return "";
  return new Date(dt).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Full requested date + time, e.g. 01/12/2026, 02:05 pm
const fmtDateTime = (dt: string) => {
  if (!dt) return "—";
  const d = new Date(dt);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

// Block "-", "+", and "e" in number inputs so only positive numbers can be typed
const blockNeg = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (["-", "+", "e", "E"].includes(e.key)) e.preventDefault();
};
// Clamp a typed value to >= 0 (handles paste / spinner)
const posOnly = (v: string) => {
  if (v === "") return "";
  const n = parseFloat(v);
  return isNaN(n) || n < 0 ? "0" : v;
};

const STEPS = [
  { label: "Request", icon: "📋", color: "#dc2626", bg: "#fee2e2" },
  { label: "Approved", icon: "✓", color: "#16a34a", bg: "#dcfce7" },
  { label: "Order", icon: "📝", color: "#ca8a04", bg: "#fef9c3" },
  { label: "PO", icon: "🧾", color: "#2563eb", bg: "#dbeafe" },
  { label: "Invoice", icon: "🗂️", color: "#111827", bg: "#e5e7eb" },
  { label: "Delivered - Stores", icon: "🏬", color: "#2563eb", bg: "#dbeafe" },
  { label: "Delivered - Site", icon: "🚚", color: "#16a34a", bg: "#dcfce7" },
];

const getEntryStep = (e: Entry): number => {
  if (e.site_saved_at) return 6;
  if (e.driver_saved_at) return 5;
  if (e.invoice_no) return 4;
  if (e.po_no) return 3;
  if (e.order_form_no) return 2;
  if (e.approved) return 1;
  return 0;
};

// Renders qty with strikethrough when admin changed it on approval
const renderEntryQty = (e: Entry) => {
  const orig = String(e.required_quantity ?? "");
  const approved = e.approved_quantity || "";
  if (approved && approved !== orig) {
    return (
      <span>
        <span
          style={{
            textDecoration: "line-through",
            color: "#9ca3af",
            marginRight: "6px",
          }}
        >
          {fmtQty(orig)}
        </span>
        <strong style={{ color: "#059669" }}>{approved}</strong>
      </span>
    );
  }
  return <span>{fmtQty(orig)}</span>;
};

// ── Per-entry stage panel ──
const EntryFlowPanel = ({
  entry,
  userRole,
  onSaveStage,
  onApprove,
}: {
  entry: Entry;
  userRole: string;
  onSaveStage: (entryId: number, action: string, data: any) => void;
  onApprove: (entryId: number, approvedQty: string, remark: string) => void;
}) => {
  const completed = getEntryStep(entry);
  const [selectedTab, setSelectedTab] = useState(completed);
  const [draft, setDraft] = useState<any>({});
  const [approveQty, setApproveQty] = useState<string>("");
  const [approveRemark, setApproveRemark] = useState("");

  useEffect(() => {
    setSelectedTab(getEntryStep(entry));
    setDraft({});
    setApproveQty(
      entry.approved_quantity || String(entry.required_quantity || ""),
    );
  }, [entry.id]);

  const isAdmin = userRole === "admin";
  const isOffice = ["office", "office_admin", "admin", "data_entry"].includes(
    userRole,
  );
  const canApprove = ["admin", "office_admin"].includes(userRole);
  const isStores = ["stores", "office", "office_admin", "admin"].includes(
    userRole,
  );

  const fStyle: React.CSSProperties = {
    width: "100%",
    padding: "7px 10px",
    fontSize: "13px",
    border: "1px solid #d1d5db",
    borderRadius: "6px",
    background: "#fff",
    boxSizing: "border-box",
  };
  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "11px",
    fontWeight: 600,
    color: "#6b7280",
    marginBottom: "4px",
    textTransform: "uppercase",
  };
  const saveBtnStyle: React.CSSProperties = {
    background: "#1f2937",
    color: "#fff",
    border: "none",
    borderRadius: "6px",
    padding: "8px 16px",
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: 600,
    marginTop: "8px",
  };

  // Lock = stage has saved_at; admin can always edit
  const isStageLocked = (stageKey: string) => {
    if (isAdmin) return false;
    const key = `${stageKey}_saved_at` as keyof Entry;
    return !!entry[key];
  };

  const SavedBadge = ({ at, by }: { at: string; by: string }) =>
    at ? (
      <div style={{ fontSize: "11px", color: "#6b7280", marginTop: "6px" }}>
        ✓ Saved {fmtDT(at)} by <strong>{by}</strong>
      </div>
    ) : null;

  const setField = (k: string, v: string) =>
    setDraft((d: any) => ({ ...d, [k]: v }));

  const stageCard: React.CSSProperties = {
    background: "#fff",
    border: "1px solid #e5e7eb",
    borderRadius: "12px",
    padding: "18px 20px",
    boxShadow: "0 1px 3px rgba(15,23,42,0.04)",
  };
  const stageGrid: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: "12px",
  };
  const detailBox: React.CSSProperties = {
    background: "#f8fafc",
    border: "1px solid #e8edf3",
    borderRadius: "8px",
    padding: "12px 14px",
    minWidth: 0,
  };
  const detailValue: React.CSSProperties = {
    fontSize: "13px",
    color: "#111827",
    fontWeight: 600,
    overflowWrap: "anywhere",
  };
  const fieldLabel = (name: string) => (
    <span style={{ ...labelStyle, marginBottom: "7px" }}>{name}</span>
  );
  const readOnlyDetail = (name: string, value: React.ReactNode) => (
    <div style={detailBox}>
      {fieldLabel(name)}
      <div style={detailValue}>{value || "—"}</div>
    </div>
  );

  const renderTab = (tab: number) => {
    // ── REQUEST ──
    if (tab === 0) {
      const isBOQ = entry.entry_type === "boq";
      return (
        <div style={stageCard}>
          <div
            style={{
              fontSize: "14px",
              fontWeight: 700,
              color: "#111827",
              marginBottom: "14px",
            }}
          >
            📋 Request details
          </div>
          <div style={stageGrid}>
            {readOnlyDetail("Product", entry.product)}
            {readOnlyDetail("Specification", entry.specification)}
            {readOnlyDetail("Part No", entry.part_number)}
            {readOnlyDetail("Quantity", renderEntryQty(entry))}
            {readOnlyDetail(
              "Required Date",
              entry.required_date ? fmtDate(entry.required_date) : "—",
            )}
            {readOnlyDetail("Requested By", entry.requested_by)}
            {readOnlyDetail("Requested At", fmtDateTime(entry.created_at))}
            {readOnlyDetail(
              "Type",
              <span
                style={{ color: isBOQ ? BOQ_TEXT_COLOR : NON_BOQ_TEXT_COLOR }}
              >
                {isBOQ ? "In BOQ" : "Not in BOQ"}
              </span>,
            )}
          </div>
          {entry.description && (
            <div style={{ ...detailBox, marginTop: "12px" }}>
              {fieldLabel("Description")}
              <div
                style={{
                  ...detailValue,
                  fontWeight: 400,
                  whiteSpace: "pre-wrap",
                }}
              >
                {entry.description}
              </div>
            </div>
          )}
        </div>
      );
    }

    // ── APPROVAL ──
    if (tab === 1) {
      if (entry.approved) {
        return (
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #d1fae5",
              borderRadius: "12px",
              padding: "18px",
              maxWidth: "900px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
                paddingBottom: "16px",
                borderBottom: "1px solid #e5e7eb",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "38px",
                  height: "38px",
                  borderRadius: "50%",
                  background: "#dcfce7",
                  color: "#15803d",
                  fontWeight: 800,
                  fontSize: "20px",
                }}
              >
                ✓
              </span>
              <div style={{ flex: "1 1 180px" }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: "15px",
                    color: "#166534",
                  }}
                >
                  Purchase request approved
                </div>
                <div
                  style={{
                    fontSize: "12px",
                    color: "#64748b",
                    marginTop: "3px",
                  }}
                >
                  Approved by{" "}
                  <strong style={{ color: "#334155" }}>
                    {entry.approved_by || "—"}
                  </strong>
                  {entry.approved_at ? ` · ${fmtDT(entry.approved_at)}` : ""}
                </div>
              </div>
              <span
                style={{
                  borderRadius: "999px",
                  padding: "5px 11px",
                  background: "#dcfce7",
                  color: "#166534",
                  fontSize: "11px",
                  fontWeight: 700,
                }}
              >
                Approved
              </span>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                gap: "12px",
                marginTop: "16px",
              }}
            >
              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: "9px",
                  padding: "13px 15px",
                }}
              >
                <div style={{ ...labelStyle, marginBottom: "8px" }}>
                  Approved quantity
                </div>
                <div
                  style={{
                    fontSize: "21px",
                    fontWeight: 750,
                    color: "#0f172a",
                  }}
                >
                  {fmtQty(entry.approved_quantity ?? entry.required_quantity)}
                </div>
              </div>
              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: "9px",
                  padding: "13px 15px",
                }}
              >
                <div style={{ ...labelStyle, marginBottom: "8px" }}>
                  Requested quantity
                </div>
                <div
                  style={{
                    fontSize: "21px",
                    fontWeight: 700,
                    color: "#475569",
                  }}
                >
                  {fmtQty(entry.required_quantity)}
                </div>
              </div>
            </div>

            <div style={{ marginTop: "16px" }}>
              <div style={{ ...labelStyle, marginBottom: "8px" }}>
                Approval remarks
              </div>
              <div
                style={{
                  padding: "13px 15px",
                  borderRadius: "9px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  color: entry.remark?.trim() ? "#334155" : "#94a3b8",
                  fontSize: "13px",
                  lineHeight: 1.6,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                }}
              >
                {entry.remark?.trim() || "No remarks added during approval."}
              </div>
            </div>
          </div>
        );
      }

      if (canApprove) {
        return (
          <div style={{ maxWidth: "400px" }}>
            <div>
              <span style={labelStyle}>Approved Quantity</span>

              <input
                style={{ ...fStyle, width: "120px" }}
                value={approveQty}
                onChange={(e) => setApproveQty(e.target.value)}
              />

              <div
                style={{
                  fontSize: "11px",
                  color: "#6b7280",
                  marginTop: "4px",
                }}
              >
                Original: {fmtQty(entry.required_quantity)} — change here if you
                want to approve a different qty
              </div>
            </div>

            {/* Remark / Description */}
            <div style={{ marginTop: "12px" }}>
              <span style={labelStyle}>Remark</span>

              <textarea
                style={{
                  ...fStyle,
                  width: "100%",
                  minHeight: "80px",
                  marginTop: "5px",
                  resize: "vertical",
                  boxSizing: "border-box",
                }}
                placeholder="Enter a remark or description..."
                value={approveRemark}
                onChange={(e) => setApproveRemark(e.target.value)}
              />
            </div>

            <button
              style={{ ...saveBtnStyle, background: "#059669" }}
              onClick={() => onApprove(entry.id, approveQty, approveRemark)}
            >
              ✓ Approve
            </button>
          </div>
        );
      }

      return (
        <div style={{ fontStyle: "italic", color: "#9ca3af" }}>
          ⏳ Waiting for approval.
        </div>
      );
    }

    // ── ORDER ──
    if (tab === 2) {
      const locked = isStageLocked("order");
      return (
        <div style={stageCard}>
          <div
            style={{ fontSize: "14px", fontWeight: 700, marginBottom: "14px" }}
          >
            📝 Order details
          </div>
          <div style={stageGrid}>
            <div>
              {fieldLabel("Order Form No")}
              {!isOffice || locked ? (
                readOnlyDetail("Saved order number", entry.order_form_no)
              ) : (
                <input
                  style={fStyle}
                  value={draft.order_form_no ?? entry.order_form_no ?? ""}
                  onChange={(e) => setField("order_form_no", e.target.value)}
                />
              )}
            </div>
            <div>
              {fieldLabel("Notes")}
              {!isOffice || locked ? (
                readOnlyDetail("Saved notes", entry.order_notes)
              ) : (
                <textarea
                  style={{ ...fStyle, minHeight: "40px", resize: "vertical" }}
                  value={draft.order_notes ?? entry.order_notes ?? ""}
                  onChange={(e) => setField("order_notes", e.target.value)}
                />
              )}
            </div>
          </div>
          <SavedBadge at={entry.order_saved_at} by={entry.order_saved_by} />
          {isOffice && !locked && (
            <button
              style={saveBtnStyle}
              onClick={() =>
                onSaveStage(entry.id, "order", {
                  order_form_no: draft.order_form_no ?? entry.order_form_no,
                  order_notes: draft.order_notes ?? entry.order_notes,
                })
              }
            >
              Save Order
            </button>
          )}
        </div>
      );
    }

    // ── PO (number + note) ──
    if (tab === 3) {
      if (!entry.approved)
        return (
          <div style={{ ...stageCard, color: "#92400e" }}>
            Approval is required before creating a purchase order.
          </div>
        );
      const locked = isStageLocked("po");
      return (
        <div style={stageCard}>
          <div
            style={{ fontSize: "14px", fontWeight: 700, marginBottom: "14px" }}
          >
            🧾 Purchase order
          </div>
          <div style={stageGrid}>
            <div>
              {locked || !isOffice ? (
                readOnlyDetail("PO Number", entry.po_no)
              ) : (
                <>
                  {fieldLabel("PO Number")}
                  <input
                    style={fStyle}
                    value={draft.po_no ?? entry.po_no ?? ""}
                    onChange={(e) => setField("po_no", e.target.value)}
                  />
                </>
              )}
            </div>
            <div>
              {locked || !isOffice ? (
                readOnlyDetail("PO Note", entry.po_notes)
              ) : (
                <>
                  {fieldLabel("PO Note")}
                  <textarea
                    style={{ ...fStyle, minHeight: "40px", resize: "vertical" }}
                    placeholder="Add a note for this PO..."
                    value={draft.po_notes ?? entry.po_notes ?? ""}
                    onChange={(e) => setField("po_notes", e.target.value)}
                  />
                </>
              )}
            </div>
          </div>
          <SavedBadge at={entry.po_saved_at} by={entry.po_saved_by} />
          {isOffice && !locked && (
            <button
              style={saveBtnStyle}
              onClick={() =>
                onSaveStage(entry.id, "po", {
                  po_no: draft.po_no ?? entry.po_no,
                  po_notes: draft.po_notes ?? entry.po_notes,
                })
              }
            >
              Save PO
            </button>
          )}
        </div>
      );
    }

    // ── INVOICE (number + amount) ──
    if (tab === 4) {
      const locked = isStageLocked("invoice");
      return (
        <div style={stageCard}>
          <div
            style={{ fontSize: "14px", fontWeight: 700, marginBottom: "14px" }}
          >
            🗂️ Invoice details
          </div>
          <div style={stageGrid}>
            <div>
              {locked || !isOffice ? (
                readOnlyDetail("Invoice Number", entry.invoice_no)
              ) : (
                <>
                  {fieldLabel("Invoice Number")}
                  <input
                    style={fStyle}
                    value={draft.invoice_no ?? entry.invoice_no ?? ""}
                    onChange={(e) => setField("invoice_no", e.target.value)}
                  />
                </>
              )}
            </div>
            <div>
              {locked || !isOffice ? (
                readOnlyDetail("Invoice Amount", fmtMoney(entry.invoice_amount))
              ) : (
                <>
                  {fieldLabel("Invoice Amount")}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    style={fStyle}
                    placeholder="0.00"
                    onKeyDown={blockNeg}
                    value={draft.invoice_amount ?? entry.invoice_amount ?? ""}
                    onChange={(e) =>
                      setField("invoice_amount", posOnly(e.target.value))
                    }
                  />
                </>
              )}
            </div>
          </div>
          <SavedBadge at={entry.invoice_saved_at} by={entry.invoice_saved_by} />
          {isOffice && !locked && (
            <button
              style={saveBtnStyle}
              onClick={() =>
                onSaveStage(entry.id, "invoice", {
                  invoice_no: draft.invoice_no ?? entry.invoice_no,
                  invoice_amount: draft.invoice_amount ?? entry.invoice_amount,
                })
              }
            >
              Save Invoice
            </button>
          )}
        </div>
      );
    }

    // ── DELIVERED - STORES ──
    if (tab === 5) {
      const locked = isStageLocked("driver");
      const fields = [
        { k: "purchase_date", l: "Purchase Date", type: "date" },
        { k: "drivers_name", l: "Driver" },
        { k: "vehicle_no", l: "Vehicle" },
        { k: "received", l: "Received By" },
        { k: "delivered_location", l: "Delivered Location" },
      ];
      return (
        <div style={stageCard}>
          <div
            style={{ fontSize: "14px", fontWeight: 700, marginBottom: "6px" }}
          >
            🏬 Delivered - Stores
          </div>
          <p style={{ fontSize: "12px", color: "#64748b", margin: "0 0 16px" }}>
            Record the delivery to stores. Confirm receipt in stores to unlock
            Delivered - Site.
          </p>
          <div style={stageGrid}>
            {fields.map((f) => (
              <div key={f.k}>
                {!isStores || locked ? (
                  readOnlyDetail(
                    f.l,
                    f.k === "purchase_date" && (entry as any)[f.k]
                      ? fmtDate((entry as any)[f.k])
                      : (entry as any)[f.k],
                  )
                ) : (
                  <>
                    {fieldLabel(f.l)}
                    <input
                      type={f.type || "text"}
                      style={fStyle}
                      value={draft[f.k] ?? (entry as any)[f.k] ?? ""}
                      onChange={(e) => setField(f.k, e.target.value)}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
          <div style={{ marginTop: "12px" }}>
            {!isStores || locked ? (
              readOnlyDetail("Delivery Notes", entry.delivery_notes)
            ) : (
              <>
                {fieldLabel("Delivery Notes")}
                <textarea
                  style={{ ...fStyle, minHeight: "70px", resize: "vertical" }}
                  value={draft.delivery_notes ?? entry.delivery_notes ?? ""}
                  onChange={(e) => setField("delivery_notes", e.target.value)}
                />
              </>
            )}
          </div>
          <div style={{ ...detailBox, marginTop: "14px" }}>
            {!isStores || locked ? (
              <div style={{ fontSize: "13px", fontWeight: 600 }}>
                {entry.received_in_stores
                  ? "✓ Received in Stores"
                  : "Not yet confirmed in stores"}
              </div>
            ) : (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  cursor: "pointer",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                <input
                  type="checkbox"
                  style={{ width: "18px", height: "18px", flexShrink: 0 }}
                  checked={
                    draft.received_in_stores ??
                    Boolean(entry.received_in_stores)
                  }
                  onChange={(e) =>
                    setDraft((d: any) => ({
                      ...d,
                      received_in_stores: e.target.checked,
                    }))
                  }
                />
                Received in Stores — unlock Delivered - Site after saving
              </label>
            )}
          </div>
          <SavedBadge at={entry.driver_saved_at} by={entry.driver_saved_by} />
          {isStores && !locked && (
            <button
              style={{ ...saveBtnStyle, background: "#2563eb" }}
              onClick={() =>
                onSaveStage(entry.id, "driver", {
                  purchase_date: draft.purchase_date ?? entry.purchase_date,
                  drivers_name: draft.drivers_name ?? entry.drivers_name,
                  vehicle_no: draft.vehicle_no ?? entry.vehicle_no,
                  received: draft.received ?? entry.received,
                  delivered_location:
                    draft.delivered_location ?? entry.delivered_location,
                  received_in_stores:
                    draft.received_in_stores ??
                    Boolean(entry.received_in_stores),
                  delivery_notes: draft.delivery_notes ?? entry.delivery_notes,
                })
              }
            >
              Save Delivered - Stores
            </button>
          )}
        </div>
      );
    }

    // ── DELIVERED - SITE ──
    if (tab === 6) {
      if (!entry.received_in_stores || !entry.driver_saved_at) {
        return (
          <div style={stageCard}>
            <div style={{ fontWeight: 700, marginBottom: "8px" }}>
              🔒 Delivered - Site
            </div>
            <div style={{ color: "#64748b", fontSize: "13px" }}>
              Complete Delivered - Stores and tick “Received in Stores” before
              entering site delivery details.
            </div>
          </div>
        );
      }
      const locked = isStageLocked("site");
      return (
        <div style={stageCard}>
          <div
            style={{ fontSize: "14px", fontWeight: 700, marginBottom: "6px" }}
          >
            🚚 Delivered - Site
          </div>
          <p style={{ fontSize: "12px", color: "#64748b", margin: "0 0 16px" }}>
            Enter the final delivery number and destination site.
          </p>
          <div style={stageGrid}>
            {[
              { k: "delivery_number", l: "Delivery Number" },
              { k: "delivered_site", l: "Delivered Site" },
            ].map((f) => (
              <div key={f.k}>
                {!isStores || locked ? (
                  readOnlyDetail(f.l, (entry as any)[f.k])
                ) : (
                  <>
                    {fieldLabel(f.l)}
                    <input
                      style={fStyle}
                      required
                      value={draft[f.k] ?? (entry as any)[f.k] ?? ""}
                      onChange={(e) => setField(f.k, e.target.value)}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
          <SavedBadge
            at={entry.site_saved_at || ""}
            by={entry.site_saved_by || ""}
          />
          {isStores && !locked && (
            <button
              style={{ ...saveBtnStyle, background: "#16a34a" }}
              onClick={() => {
                const delivery_number = String(
                  draft.delivery_number ?? entry.delivery_number ?? "",
                ).trim();
                const delivered_site = String(
                  draft.delivered_site ?? entry.delivered_site ?? "",
                ).trim();
                if (!delivery_number || !delivered_site) {
                  alert("Delivery number and delivered site are required.");
                  return;
                }
                onSaveStage(entry.id, "site", {
                  delivery_number,
                  delivered_site,
                });
              }}
            >
              Save Delivered - Site
            </button>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <div
      style={{
        display: "flex",
        minHeight: "160px",
        background: "#fafafa",
        borderTop: "1px solid #e5e7eb",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          minWidth: "140px",
          borderRight: "1px solid #e5e7eb",
        }}
      >
        {STEPS.map((s, i) => {
          if (i === 6 && (!entry.received_in_stores || !entry.driver_saved_at))
            return null;
          const done = i <= completed;
          const isSelected = i === selectedTab;
          return (
            <button
              key={i}
              onClick={() => setSelectedTab(i)}
              style={{
                padding: "10px 14px",
                fontSize: "12px",
                fontWeight: 600,
                color: isSelected ? "#111827" : done ? "#374151" : "#9ca3af",
                background: isSelected ? "#f3f4f6" : "transparent",
                borderLeft: isSelected
                  ? "3px solid #1f2937"
                  : "3px solid transparent",
                border: "none",
                textAlign: "left",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <span>{done && i < completed ? "✓" : s.icon}</span>
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>
      <div style={{ flex: 1, padding: "16px 20px" }}>
        <div
          style={{
            fontSize: "13px",
            fontWeight: 700,
            color: "#111827",
            textTransform: "uppercase",
            letterSpacing: "0.5px",
            marginBottom: "12px",
          }}
        >
          {STEPS[selectedTab].icon} {STEPS[selectedTab].label}
        </div>
        {renderTab(selectedTab)}
      </div>
    </div>
  );
};

type TabKey =
  | "customer"
  | "boq"
  | "Item"
  | "TransportMaster"
  | "TransportSummary";

const TABS: { key: TabKey; label: string; color: string }[] = [
  { key: "customer", label: "📋 Customer Purchasing", color: "#667eea" },
  { key: "boq", label: "📊 BOQ Master", color: "#0891b2" },
  { key: "Item", label: "📑 Item Summary", color: "#0891b2" },
  { key: "TransportMaster", label: "🚛 Transport Master", color: "#0891b2" },
  { key: "TransportSummary", label: "📈 Transport Summary", color: "#0891b2" },
];

const emptyEntryForm = {
  product: "",
  specification: "",
  part_number: "",
  required_quantity: "",
  required_date: "",
  description: "",
};

const CustomerPurchasingDashboard = () => {
  const navigate = useNavigate();
  const { customerId } = useParams();
  const location = useLocation();

  const [user, setUser] = useState<any>(null);
  const [customerName, setCustomerName] = useState(
    location.state?.customer?.name || "",
  );
  const [entries, setEntries] = useState<Entry[]>([]);
  const [boqItems, setBOQItems] = useState<BOQItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [expandedEntryId, setExpandedEntryId] = useState<number | null>(null);
  const [openSummaryRows, setOpenSummaryRows] = useState<Set<string>>(
    new Set(),
  );

  // ── Unified entry form (BOQ and non-BOQ share one form) ──
  const [showEntryForm, setShowEntryForm] = useState(false);
  const [entryForm, setEntryForm] = useState(emptyEntryForm);
  // "" = automatic, "none" = user chose "Not in BOQ", otherwise a BOQ item id
  const [pickedItemId, setPickedItemId] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);

  // Tab control
  const [activeTab, setActiveTab] = useState<TabKey>("customer");

  // BOQ master management
  const [showBOQMasterForm, setShowBOQMasterForm] = useState(false);
  const [editingBOQItem, setEditingBOQItem] = useState<BOQItem | null>(null);
  const [boqMasterForm, setBOQMasterForm] = useState({
    item_name: "",
    specification: "",
    part_number: "",
    boq_quantity: "",
    available_quantity: "",
  });
  const [savingBOQMaster, setSavingBOQMaster] = useState(false);
  const [boqDone, setBOQDone] = useState(false);

  const token = () => localStorage.getItem("token");
  const hdr = () => ({ Authorization: `Bearer ${token()}` });

  // Keep the selected project across refreshes without mixing customers.
  const projectStorageKey = `purchasing:selected-project:${customerId}`;
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(
    () => {
      const fromNavigation = Number(location.state?.project?.id);
      if (Number.isSafeInteger(fromNavigation) && fromNavigation > 0)
        return fromNavigation;
      const fromSession = Number(
        sessionStorage.getItem(`purchasing:selected-project:${customerId}`),
      );
      return Number.isSafeInteger(fromSession) && fromSession > 0
        ? fromSession
        : null;
    },
  );

  useEffect(() => {
    const fromNavigation = Number(location.state?.project?.id);
    if (Number.isSafeInteger(fromNavigation) && fromNavigation > 0) {
      sessionStorage.setItem(projectStorageKey, String(fromNavigation));
      setSelectedProjectId(fromNavigation);
      return;
    }
    // If navigation state was lost, validate the stored project against the server.
    let cancelled = false;
    axios
      .get(`${API_BASE}/purchasing/customers/${customerId}/projects`, {
        headers: hdr(),
      })
      .then(({ data }) => {
        if (cancelled) return;
        const available = data?.projects || [];
        const stored = Number(sessionStorage.getItem(projectStorageKey));
        const matching = available.find(
          (p: { id: number }) => Number(p.id) === stored,
        );
        const resolved =
          matching || (available.length === 1 ? available[0] : null);
        if (resolved) {
          sessionStorage.setItem(projectStorageKey, String(resolved.id));
          setSelectedProjectId(Number(resolved.id));
        } else {
          sessionStorage.removeItem(projectStorageKey);
          setSelectedProjectId(null);
        }
      })
      .catch((error) =>
        console.error("Unable to resolve Purchasing project:", error),
      );
    return () => {
      cancelled = true;
    };
  }, [customerId, location.state?.project?.id]);

  // All write operations use this helper; never save silently without a project.
  const writeHdr = () => {
    if (!selectedProjectId || !Number.isSafeInteger(selectedProjectId)) {
      throw new Error(
        "No Purchasing project selected. Return to the customer projects page and open the correct project before saving.",
      );
    }
    return { ...hdr(), "X-Purchasing-Project-Id": String(selectedProjectId) };
  };
  const BASE = `${API_BASE}/boq/customer/${customerId}/entries`;

  const isAdmin = user?.role === "admin";
  const canAddBOQ = ["admin", "data_entry"].includes(user?.role || ""); // add new items
  const canEditBOQ = ["admin", "data_entry"].includes(user?.role || "");
  const canViewBOQ = true; // all roles can view the BOQ Master tab

  useEffect(() => {
    const u = localStorage.getItem("user");
    if (u) setUser(JSON.parse(u));
    if (!customerName) fetchCustomer();
  }, [customerId]);

  // Load data only once the project is known; clear when switching projects.
  useEffect(() => {
    setEntries([]);
    setBOQItems([]);
    setBOQDone(false);
    setExpandedEntryId(null);
    setShowEntryForm(false);
    if (!selectedProjectId) return;
    fetchEntries();
    fetchBOQItems();
  }, [customerId, selectedProjectId]);

  const fetchCustomer = async () => {
    try {
      const r = await axios.get(
        `${API_BASE}/purchasing/customers/${customerId}`,
        { headers: hdr() },
      );
      if (r.data.customer) setCustomerName(r.data.customer.name);
    } catch {}
  };

  const fetchEntries = async () => {
    try {
      const r = await axios.get(BASE, {
        headers: hdr(),
        params: { project_id: selectedProjectId },
      });
      setEntries(r.data.entries || []);
    } catch (error) {
      console.error("Failed to load entries:", error);
    }
  };

  const fetchBOQItems = async () => {
    try {
      const r = await axios.get(`${API_BASE}/boq`, {
        headers: hdr(),
        params: { customer_id: customerId, project_id: selectedProjectId },
      });
      const items: BOQItem[] = r.data.items || [];
      setBOQItems(items);
      // A BOQ is complete only if it contains items and every item is locked.
      setBOQDone(
        items.length > 0 && items.every((item) => item.boq_locked === true),
      );
    } catch (error) {
      console.error("Failed to load BOQ items:", error);
    }
  };

  // ── Unified entry form logic ──
  const typedName = entryForm.product.trim().toLowerCase();

  // BOQ items (of this project) whose name matches what was typed
  const matchingItems = typedName
    ? boqItems.filter((i) => i.item_name.trim().toLowerCase() === typedName)
    : [];

  // Same product name has several specs → the user must pick one
  const needsSpecChoice = matchingItems.length > 1 && pickedItemId === "";

  // The BOQ item this entry is linked to. null = "not in BOQ" (automatic).
  const selectedBOQItem: BOQItem | null =
    pickedItemId === "none"
      ? null
      : pickedItemId !== ""
        ? (matchingItems.find((i) => String(i.id) === pickedItemId) ?? null)
        : matchingItems.length === 1
          ? matchingItems[0]
          : null;

  const showManualFields = !selectedBOQItem && !needsSpecChoice;

  // Product suggestions from the BOQ list
  const suggestions = Array.from(new Set(boqItems.map((i) => i.item_name)))
    .filter((name) => name.toLowerCase().includes(typedName))
    .slice(0, 50);

  const remainingOfSelected = selectedBOQItem
    ? parseFloat(String(selectedBOQItem.remaining_quantity)) || 0
    : 0;
  const requiredNum = parseFloat(entryForm.required_quantity) || 0;

  const resetEntryForm = () => {
    setEntryForm(emptyEntryForm);
    setPickedItemId("");
    setShowDropdown(false);
  };

  const handleEntrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryForm.product.trim()) {
      alert("Product is required");
      return;
    }
    if (needsSpecChoice) {
      alert("This product has more than one specification. Please select one.");
      return;
    }
    setSaving(true);
    try {
      await axios.post(
        BASE,
        {
          // The server saves it as a BOQ entry when boq_item_id is present,
          // otherwise it automatically goes to "not in BOQ".
          boq_item_id: selectedBOQItem ? selectedBOQItem.id : null,
          product: selectedBOQItem
            ? selectedBOQItem.item_name
            : entryForm.product.trim(),
          specification: selectedBOQItem
            ? selectedBOQItem.specification || ""
            : entryForm.specification,
          part_number: selectedBOQItem ? "" : entryForm.part_number,
          required_quantity: entryForm.required_quantity,
          required_date: entryForm.required_date,
          description: entryForm.description,
        },
        { headers: writeHdr() },
      );
      resetEntryForm();
      setShowEntryForm(false);
      fetchEntries();
      fetchBOQItems();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to add");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this entry?")) return;
    try {
      await axios.delete(`${BASE}/${id}`, { headers: writeHdr() });
      fetchEntries();
      fetchBOQItems();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to delete");
    }
  };

  const handleSaveStage = async (
    entryId: number,
    action: string,
    data: any,
  ) => {
    try {
      const r = await axios.put(`${BASE}/${entryId}/${action}`, data, {
        headers: writeHdr(),
      });
      setEntries((prev) =>
        prev.map((e) => (e.id === entryId ? r.data.entry : e)),
      );
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to save");
    }
  };

  const handleApprove = async (
    entryId: number,
    approvedQty: string,
    remark: string,
  ) => {
    try {
      const r = await axios.put(
        `${BASE}/${entryId}/approve`,
        { approved_quantity: approvedQty, remark: remark },
        { headers: writeHdr() },
      );
      setEntries((prev) =>
        prev.map((e) => (e.id === entryId ? r.data.entry : e)),
      );
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to approve");
    }
  };

  // ── BOQ MASTER handlers ──
  const handleBOQMasterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBOQMaster(true);
    try {
      if (editingBOQItem) {
        await axios.put(`${API_BASE}/boq/${editingBOQItem.id}`, boqMasterForm, {
          headers: writeHdr(),
        });
      } else {
        await axios.post(
          `${API_BASE}/boq`,
          {
            ...boqMasterForm,
            customer_id: customerId,
            project_id: selectedProjectId,
          },
          { headers: writeHdr() },
        );
      }
      setBOQMasterForm({
        item_name: "",
        specification: "",
        part_number: "",
        boq_quantity: "",
        available_quantity: "",
      });
      setShowBOQMasterForm(false);
      setEditingBOQItem(null);
      fetchBOQItems();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to save");
    } finally {
      setSavingBOQMaster(false);
    }
  };

  const handleBOQMasterDelete = async (id: number, name: string) => {
    if (!confirm(`Delete "${name}"?`)) return;
    try {
      await axios.delete(`${API_BASE}/boq/${id}`, {
        headers: writeHdr(),
      });
      fetchBOQItems();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to delete");
    }
  };

  const startEditBOQMaster = (item: BOQItem) => {
    setEditingBOQItem(item);
    setBOQMasterForm({
      item_name: item.item_name,
      specification: item.specification,
      part_number: item.part_number,
      boq_quantity: String(item.boq_quantity),
      available_quantity: String(item.available_quantity),
    });
    setShowBOQMasterForm(true);
  };

  const handleBOQDone = async () => {
    if (boqItems.length === 0) {
      alert("Please add at least one BOQ item before clicking Done.");
      return;
    }

    if (
      !confirm(
        "Are you sure you have finished adding all BOQ items? Once completed, the BOQ Master cannot be changed.",
      )
    ) {
      return;
    }

    try {
      await axios.put(
        `${API_BASE}/boq/customer/${customerId}/complete`,
        {},
        { headers: writeHdr() },
      );

      setBOQDone(true);
      setShowBOQMasterForm(false);
      setEditingBOQItem(null);

      alert("BOQ Master has been completed and locked.");
    } catch (err: any) {
      alert(
        err.response?.data?.error ||
          err.message ||
          "Failed to complete BOQ Master",
      );
    }
  };

  // ── One sheet: numbering and order ──
  // No. 1 = oldest entry. The sheet shows the newest first, so No. 1 ends
  // up at the bottom.
  const numberById = new Map<number, number>();
  [...entries]
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
        a.id - b.id,
    )
    .forEach((e, i) => numberById.set(e.id, i + 1));

  const sheetEntries = [...entries].sort((a, b) => {
    if (SINK_DELIVERED_TO_BOTTOM) {
      const d =
        (getEntryStep(a) === 6 ? 1 : 0) - (getEntryStep(b) === 6 ? 1 : 0);
      if (d !== 0) return d;
    }
    return (numberById.get(b.id) || 0) - (numberById.get(a.id) || 0);
  });

  const boqCount = entries.filter((e) => e.entry_type === "boq").length;
  const nonBOQCount = entries.length - boqCount;

  const inp: React.CSSProperties = {
    width: "100%",
    padding: "7px 10px",
    fontSize: "13px",
    border: "1px solid #d1d5db",
    borderRadius: "6px",
    boxSizing: "border-box",
  };
  const lbl: React.CSSProperties = {
    display: "block",
    fontSize: "11px",
    fontWeight: 600,
    color: "#6b7280",
    marginBottom: "4px",
    textTransform: "uppercase" as const,
  };
  const th: React.CSSProperties = {
    padding: "10px 14px",
    fontSize: "12px",
    fontWeight: 600,
    color: "#374151",
    background: "#f9fafb",
    textAlign: "left" as const,
    borderBottom: "1px solid #e5e7eb",
  };
  const td = (extra?: React.CSSProperties): React.CSSProperties => ({
    padding: "10px 14px",
    fontSize: "13px",
    borderBottom: "1px solid #f3f4f6",
    ...extra,
  });

  const sheetColSpan = isAdmin ? 13 : 12;

  return (
    <div className="project-dashboard">
      <AppHeader />

      <div className="project-main-content">
        <div className="project-header-row">
          <div>
            <h2 style={{ margin: 0 }}>{customerName}</h2>
            <p
              style={{
                color: "#6b7280",
                fontSize: "0.875rem",
                marginTop: "4px",
              }}
            >
              Purchasing Dashboard
            </p>
          </div>
          <button
            className="btn-back"
            onClick={() => navigate("/purchasing/customer-list")}
          >
            ← Back
          </button>
        </div>

        {!selectedProjectId && (
          <div
            style={{
              padding: "10px 14px",
              background: "#fff7ed",
              border: "1px solid #fed7aa",
              borderRadius: "8px",
              color: "#c2410c",
              fontSize: "13px",
              marginBottom: "16px",
            }}
          >
            No project selected. Go back and open a project from the project
            list.
          </div>
        )}

        {/* ── TAB BAR ── */}
        {canViewBOQ && (
          <div
            style={{
              display: "flex",
              gap: "4px",
              marginBottom: "20px",
              borderBottom: "2px solid #e0e0e0",
            }}
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setActiveTab(t.key)}
                style={{
                  padding: "10px 18px",
                  fontSize: "13px",
                  fontWeight: 600,
                  border: "none",
                  borderBottom:
                    activeTab === t.key
                      ? `3px solid ${t.color}`
                      : "3px solid transparent",
                  background: "none",
                  cursor: "pointer",
                  color: activeTab === t.key ? t.color : "#555",
                  marginBottom: "-2px",
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {/* ══ CUSTOMER TAB: ONE SHEET ══ */}
        {activeTab === "customer" && (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "12px",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>
                  Purchasing Entries
                </h3>
                <p
                  style={{
                    margin: "2px 0 0",
                    fontSize: "12px",
                    color: "#6b7280",
                  }}
                >
                  {entries.length} entries ·{" "}
                  <span style={{ color: BOQ_TEXT_COLOR, fontWeight: 600 }}>
                    {boqCount} in BOQ
                  </span>{" "}
                  ·{" "}
                  <span style={{ color: NON_BOQ_TEXT_COLOR, fontWeight: 600 }}>
                    {nonBOQCount} not in BOQ
                  </span>
                </p>
              </div>
              {boqDone && !showEntryForm && (
                <button
                  className="btn-save-project"
                  onClick={async () => {
                    await fetchBOQItems();
                    setShowEntryForm(true);
                  }}
                >
                  + Add Entry
                </button>
              )}
            </div>

            {!boqDone && (
              <div
                style={{
                  padding: "10px 14px",
                  background: "#fff7ed",
                  border: "1px solid #fed7aa",
                  borderRadius: "8px",
                  color: "#c2410c",
                  fontSize: "13px",
                  marginBottom: "12px",
                }}
              >
                🔒 Customer Purchasing is locked until the BOQ Master is
                completed.
              </div>
            )}

            {/* ── ONE ADD-ENTRY FORM ── */}
            {showEntryForm && (
              <div
                style={{
                  background: "#fff",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "20px 24px",
                  marginBottom: "16px",
                  boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
                }}
              >
                <form onSubmit={handleEntrySubmit}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "repeat(auto-fill, minmax(180px, 1fr))",
                      gap: "12px",
                      marginBottom: "16px",
                    }}
                  >
                    {/* Product: type anything; suggestions come from the BOQ */}
                    <div style={{ position: "relative", gridColumn: "span 2" }}>
                      <label style={lbl}>Product *</label>
                      <input
                        value={entryForm.product}
                        placeholder="Search the BOQ or type a new product..."
                        style={inp}
                        onChange={(e) => {
                          setEntryForm((p) => ({
                            ...p,
                            product: e.target.value,
                          }));
                          setPickedItemId("");
                          setShowDropdown(true);
                        }}
                        onFocus={() => setShowDropdown(true)}
                      />
                      {showDropdown && suggestions.length > 0 && (
                        <div
                          style={{
                            position: "absolute",
                            top: "100%",
                            left: 0,
                            right: 0,
                            background: "#fff",
                            border: "1px solid #e5e7eb",
                            borderRadius: "8px",
                            boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
                            zIndex: 100,
                            maxHeight: "200px",
                            overflowY: "auto",
                          }}
                        >
                          {suggestions.map((name) => (
                            <div
                              key={name}
                              onClick={() => {
                                setEntryForm((p) => ({ ...p, product: name }));
                                setPickedItemId("");
                                setShowDropdown(false);
                              }}
                              style={{
                                padding: "10px 14px",
                                cursor: "pointer",
                                borderBottom: "1px solid #f3f4f6",
                                fontSize: "13px",
                                fontWeight: 500,
                              }}
                              onMouseEnter={(e) =>
                                (e.currentTarget.style.background = "#f9fafb")
                              }
                              onMouseLeave={(e) =>
                                (e.currentTarget.style.background = "#fff")
                              }
                            >
                              {name}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Specification: dropdown when the product is in the BOQ */}
                    {matchingItems.length > 0 && (
                      <div style={{ gridColumn: "span 2" }}>
                        <label style={lbl}>Specification *</label>
                        <select
                          value={
                            pickedItemId !== ""
                              ? pickedItemId
                              : matchingItems.length === 1
                                ? String(matchingItems[0].id)
                                : ""
                          }
                          style={inp}
                          onChange={(e) => setPickedItemId(e.target.value)}
                        >
                          {matchingItems.length > 1 && (
                            <option value="">Select specification...</option>
                          )}
                          {matchingItems.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.specification || "(no spec)"} — Remaining:{" "}
                              {fmtQty(item.remaining_quantity)}
                            </option>
                          ))}
                          <option value="none">
                            Not in BOQ — enter manually
                          </option>
                        </select>
                      </div>
                    )}

                    {/* Manual spec / part no: only when the item is not in the BOQ */}
                    {showManualFields && (
                      <>
                        <div>
                          <label style={lbl}>Specification</label>
                          <input
                            value={entryForm.specification}
                            style={inp}
                            placeholder="e.g. 2HP, 220V"
                            onChange={(e) =>
                              setEntryForm((p) => ({
                                ...p,
                                specification: e.target.value,
                              }))
                            }
                          />
                        </div>
                        <div>
                          <label style={lbl}>Part Number</label>
                          <input
                            value={entryForm.part_number}
                            style={inp}
                            placeholder="Part no."
                            onChange={(e) =>
                              setEntryForm((p) => ({
                                ...p,
                                part_number: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </>
                    )}

                    {/* Available qty only makes sense for BOQ items */}
                    {selectedBOQItem && (
                      <div>
                        <label style={lbl}>Available Qty</label>
                        <input
                          value={String(remainingOfSelected)}
                          style={{
                            ...inp,
                            background: "#f9fafb",
                            color: "#6b7280",
                          }}
                          readOnly
                        />
                      </div>
                    )}

                    <div>
                      <label style={lbl}>Required Qty *</label>
                      <input
                        type="number"
                        min="0"
                        value={entryForm.required_quantity}
                        style={inp}
                        placeholder="0"
                        onKeyDown={blockNeg}
                        onChange={(e) =>
                          setEntryForm((p) => ({
                            ...p,
                            required_quantity: posOnly(e.target.value),
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label style={lbl}>Required Date</label>
                      <input
                        type="date"
                        value={entryForm.required_date}
                        style={inp}
                        onChange={(e) =>
                          setEntryForm((p) => ({
                            ...p,
                            required_date: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div style={{ gridColumn: "span 2" }}>
                      <label style={lbl}>Description</label>
                      <input
                        value={entryForm.description}
                        style={inp}
                        placeholder="Description"
                        onChange={(e) =>
                          setEntryForm((p) => ({
                            ...p,
                            description: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>

                  {/* Where will this entry go? */}
                  {entryForm.product.trim() && !needsSpecChoice && (
                    <div
                      style={{
                        marginBottom: "12px",
                        fontSize: "13px",
                        fontWeight: 600,
                        color: selectedBOQItem
                          ? BOQ_TEXT_COLOR
                          : NON_BOQ_TEXT_COLOR,
                      }}
                    >
                      {selectedBOQItem
                        ? "✓ This item is in the BOQ. It will be saved as a BOQ entry."
                        : "This item is not in the BOQ. It will be saved as Not in BOQ."}
                    </div>
                  )}

                  {/* Shortage warning (BOQ items only) */}
                  {selectedBOQItem &&
                    entryForm.required_quantity &&
                    requiredNum > remainingOfSelected && (
                      <div
                        style={{
                          background: "#fef2f2",
                          border: "1px solid #fecaca",
                          borderRadius: "8px",
                          padding: "10px 14px",
                          marginBottom: "12px",
                          fontSize: "13px",
                          color: "#dc2626",
                        }}
                      >
                        ⚠️ Shortage: Required{" "}
                        <strong>{entryForm.required_quantity}</strong> but only{" "}
                        <strong>{remainingOfSelected}</strong> available in BOQ.{" "}
                        <strong>{remainingOfSelected}</strong> will be recorded
                        as a BOQ entry, and the remaining{" "}
                        <strong>{requiredNum - remainingOfSelected}</strong>{" "}
                        will be added as Not in BOQ.
                      </div>
                    )}

                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="submit"
                      className="btn-save-project"
                      disabled={
                        saving ||
                        !entryForm.product.trim() ||
                        needsSpecChoice ||
                        !selectedProjectId
                      }
                    >
                      {saving ? "Saving..." : "✓ Add Entry"}
                    </button>
                    <button
                      type="button"
                      className="btn-back"
                      onClick={() => {
                        resetEntryForm();
                        setShowEntryForm(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* ── THE SHEET ── */}
            <div
              style={{
                background: "#fff",
                borderRadius: "12px",
                border: "1px solid #e5e7eb",
                overflow: "hidden",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, width: "30px" }}></th>
                    <th style={{ ...th, width: "50px" }}>No</th>
                    <th style={th}>Product</th>
                    <th style={th}>Specification</th>
                    <th style={th}>Part No</th>
                    <th style={th}>Available Qty</th>
                    <th style={th}>Required Qty</th>
                    <th style={th}>Required Date</th>
                    <th style={th}>Requested At</th>
                    <th style={th}>Description</th>
                    <th style={th}>Delivered Location</th>
                    <th style={th}>Requested By</th>
                    {isAdmin && <th style={th}></th>}
                  </tr>
                </thead>
                <tbody>
                  {sheetEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={sheetColSpan}
                        style={td({
                          textAlign: "center",
                          color: "#9ca3af",
                          padding: "40px",
                        })}
                      >
                        No entries yet.
                      </td>
                    </tr>
                  ) : (
                    sheetEntries.map((entry) => {
                      const stage = STEPS[getEntryStep(entry)];
                      const isDelivered = getEntryStep(entry) === 6;
                      const isBOQ = entry.entry_type === "boq";
                      const isShortage = (entry.description || "").includes(
                        "Shortage from BOQ stock",
                      );
                      // BOQ rows are black, not-in-BOQ rows are red
                      const rowColor = isBOQ
                        ? BOQ_TEXT_COLOR
                        : NON_BOQ_TEXT_COLOR;

                      return (
                        <React.Fragment key={entry.id}>
                          <tr
                            style={{
                              background: isDelivered ? "#f3f4f6" : "#fff",
                              opacity: isDelivered ? 0.55 : 1,
                              color: rowColor,
                            }}
                            onMouseEnter={(e) =>
                              (e.currentTarget.style.background = isDelivered
                                ? "#f3f4f6"
                                : "#f9fafb")
                            }
                            onMouseLeave={(e) =>
                              (e.currentTarget.style.background = isDelivered
                                ? "#f3f4f6"
                                : "#fff")
                            }
                          >
                            <td
                              style={td({
                                width: "30px",
                                textAlign: "center",
                                cursor: "pointer",
                              })}
                              onClick={() =>
                                setExpandedEntryId(
                                  expandedEntryId === entry.id
                                    ? null
                                    : entry.id,
                                )
                              }
                            >
                              <span
                                style={{
                                  display: "inline-block",
                                  transition: "transform 0.2s",
                                  transform:
                                    expandedEntryId === entry.id
                                      ? "rotate(90deg)"
                                      : "none",
                                  color: stage.color,
                                  fontWeight: 700,
                                }}
                              >
                                ▶
                              </span>
                            </td>
                            <td
                              style={td({
                                width: "50px",
                                textAlign: "center",
                                fontWeight: 600,
                              })}
                            >
                              {numberById.get(entry.id)}
                            </td>
                            <td style={td({ fontWeight: 600 })}>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  flexWrap: "wrap",
                                }}
                              >
                                <span>{entry.product}</span>
                                <span
                                  style={{
                                    fontSize: "10px",
                                    fontWeight: 700,
                                    color: stage.color,
                                    background: stage.bg,
                                    padding: "2px 8px",
                                    borderRadius: "4px",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {stage.label}
                                </span>
                                {isShortage && (
                                  <span
                                    style={{
                                      fontSize: "10px",
                                      fontWeight: 700,
                                      background: "#fecaca",
                                      color: "#dc2626",
                                      padding: "1px 6px",
                                      borderRadius: "4px",
                                    }}
                                  >
                                    SHORTAGE
                                  </span>
                                )}
                              </div>
                            </td>
                            <td style={td()}>{entry.specification || "—"}</td>
                            <td style={td()}>{entry.part_number || "—"}</td>
                            <td style={td()}>
                              {isBOQ ? fmtQty(entry.available_quantity) : "—"}
                            </td>
                            <td style={td({ fontWeight: 600 })}>
                              {fmtQty(entry.required_quantity)}
                            </td>
                            <td style={td()}>
                              {entry.required_date
                                ? fmtDate(entry.required_date)
                                : "—"}
                            </td>
                            <td style={td({ whiteSpace: "nowrap" })}>
                              {fmtDateTime(entry.created_at)}
                            </td>
                            <td style={td({ maxWidth: "320px" })}>
                              {entry.description || "—"}
                            </td>
                            <td style={td()}>
                              {entry.delivered_location || "—"}
                            </td>
                            <td style={td()}>{entry.requested_by || "—"}</td>
                            {isAdmin && (
                              <td style={td({ textAlign: "center" })}>
                                <button
                                  onClick={() => handleDelete(entry.id)}
                                  style={{
                                    background: "none",
                                    border: "none",
                                    cursor: "pointer",
                                    color: "#d1d5db",
                                    fontSize: "16px",
                                  }}
                                  onMouseEnter={(e) =>
                                    (e.currentTarget.style.color = "#ef4444")
                                  }
                                  onMouseLeave={(e) =>
                                    (e.currentTarget.style.color = "#d1d5db")
                                  }
                                >
                                  🗑️
                                </button>
                              </td>
                            )}
                          </tr>

                          {expandedEntryId === entry.id && (
                            <tr>
                              <td colSpan={sheetColSpan} style={{ padding: 0 }}>
                                <EntryFlowPanel
                                  entry={entry}
                                  userRole={user?.role || "user"}
                                  onSaveStage={handleSaveStage}
                                  onApprove={handleApprove}
                                />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ══ BOQ MASTER TAB ══ */}
        {activeTab === "boq" && canViewBOQ && (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "12px",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>
                  BOQ Master Items
                </h3>
                <p
                  style={{
                    margin: "2px 0 0",
                    fontSize: "12px",
                    color: "#6b7280",
                  }}
                >
                  {boqItems.length} items in BOQ
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                {canAddBOQ && !boqDone && !showBOQMasterForm && (
                  <button
                    className="btn-save-project"
                    style={{ background: "#0891b2" }}
                    onClick={() => {
                      setShowBOQMasterForm(true);
                      setEditingBOQItem(null);
                      setBOQMasterForm({
                        specification: "",
                        item_name: "",
                        part_number: "",
                        boq_quantity: "",
                        available_quantity: "",
                      });
                    }}
                  >
                    + Add Item
                  </button>
                )}
                {canAddBOQ && !boqDone && (
                  <button
                    className="btn-save-project"
                    style={{ background: "#16a34a" }}
                    onClick={handleBOQDone}
                  >
                    ✓ Done
                  </button>
                )}
              </div>
            </div>

            {/* BOQ Master Add/Edit Form */}
            {canAddBOQ && showBOQMasterForm && (
              <div
                style={{
                  background: "#fff",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "20px 24px",
                  marginBottom: "16px",
                  boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
                }}
              >
                <h3
                  style={{
                    margin: "0 0 16px",
                    fontSize: "0.95rem",
                    fontWeight: 700,
                  }}
                >
                  {editingBOQItem ? "Edit BOQ Item" : "New BOQ Item"}
                </h3>
                <form onSubmit={handleBOQMasterSubmit}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "repeat(auto-fill, minmax(180px, 1fr))",
                      gap: "12px",
                      marginBottom: "16px",
                    }}
                  >
                    <div>
                      <label style={lbl}>Item Name *</label>
                      <input
                        value={boqMasterForm.item_name}
                        style={inp}
                        placeholder="Item name"
                        onChange={(e) =>
                          setBOQMasterForm((p) => ({
                            ...p,
                            item_name: e.target.value,
                          }))
                        }
                        required
                      />
                    </div>
                    <div>
                      <label style={lbl}>Specification</label>
                      <input
                        value={boqMasterForm.specification}
                        style={inp}
                        placeholder=""
                        onChange={(e) =>
                          setBOQMasterForm((p) => ({
                            ...p,
                            specification: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label style={lbl}>Part Number</label>
                      <input
                        value={boqMasterForm.part_number}
                        style={inp}
                        placeholder="Part no."
                        onChange={(e) =>
                          setBOQMasterForm((p) => ({
                            ...p,
                            part_number: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label style={lbl}>Available Quantity</label>
                      <input
                        type="number"
                        min="0"
                        value={boqMasterForm.available_quantity}
                        style={inp}
                        placeholder="0"
                        onKeyDown={blockNeg}
                        onChange={(e) =>
                          setBOQMasterForm((p) => ({
                            ...p,
                            available_quantity: posOnly(e.target.value),
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="submit"
                      className="btn-save-project"
                      disabled={savingBOQMaster}
                    >
                      {savingBOQMaster
                        ? "Saving..."
                        : editingBOQItem
                          ? "✓ Update"
                          : "✓ Add Item"}
                    </button>
                    <button
                      type="button"
                      className="btn-back"
                      onClick={() => {
                        setShowBOQMasterForm(false);
                        setEditingBOQItem(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* BOQ Master Table */}
            <div
              style={{
                background: "#fff",
                borderRadius: "12px",
                border: "1px solid #e5e7eb",
                overflow: "hidden",
                boxShadow: "0 1px 4px rgba(0,0,0,0.04)",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={th}>Item Name</th>
                    <th style={th}>Specification</th>
                    <th style={th}>Part Number</th>
                    <th style={th}>Available Qty</th>
                    <th style={th}>Remaining Qty</th>
                    {isAdmin && (
                      <th style={{ ...th, textAlign: "center" as const }}>
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {boqItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isAdmin ? 6 : 5}
                        style={td({
                          textAlign: "center",
                          color: "#9ca3af",
                          padding: "40px",
                        })}
                      >
                        {canEditBOQ
                          ? "No BOQ items yet. Click + Add Item to get started."
                          : "No BOQ items yet."}
                      </td>
                    </tr>
                  ) : (
                    boqItems.map((item) => {
                      const remaining =
                        parseFloat(String(item.remaining_quantity)) || 0;
                      const isLow =
                        remaining < parseFloat(String(item.boq_quantity)) * 0.2;
                      const isDepleted = remaining <= 0;
                      return (
                        <tr
                          key={item.id}
                          onMouseEnter={(e) =>
                            (e.currentTarget.style.background = "#f9fafb")
                          }
                          onMouseLeave={(e) =>
                            (e.currentTarget.style.background = "#fff")
                          }
                        >
                          <td style={td({ fontWeight: 500 })}>
                            {item.item_name}
                          </td>
                          <td style={td()}>{item.specification || "—"}</td>
                          <td style={td()}>{item.part_number || "—"}</td>
                          <td style={td()}>
                            {fmtQty(item.available_quantity)}
                          </td>
                          <td style={td()}>
                            <span
                              style={{
                                fontWeight: 600,
                                color: isDepleted
                                  ? "#dc2626"
                                  : isLow
                                    ? "#d97706"
                                    : "#16a34a",
                                background: isDepleted
                                  ? "#fef2f2"
                                  : isLow
                                    ? "#fffbeb"
                                    : "#f0fdf4",
                                padding: "2px 8px",
                                borderRadius: "6px",
                                fontSize: "12px",
                              }}
                            >
                              {remaining <= 0 ? "0 (Depleted)" : remaining}
                            </span>
                          </td>
                          {isAdmin && (
                            <td style={td({ textAlign: "center" })}>
                              {/* Items can only be edited or deleted before the BOQ is completed */}
                              {boqDone ? (
                                "—"
                              ) : (
                                <div
                                  style={{
                                    display: "flex",
                                    gap: "6px",
                                    justifyContent: "center",
                                  }}
                                >
                                  <button
                                    onClick={() => startEditBOQMaster(item)}
                                    style={{
                                      background: "#f3f4f6",
                                      border: "1px solid #e5e7eb",
                                      borderRadius: "4px",
                                      padding: "4px 10px",
                                      cursor: "pointer",
                                      fontSize: "12px",
                                      fontWeight: 600,
                                    }}
                                  >
                                    ✏️ Edit
                                  </button>
                                  <button
                                    onClick={() =>
                                      handleBOQMasterDelete(
                                        item.id,
                                        item.item_name,
                                      )
                                    }
                                    style={{
                                      background: "#fef2f2",
                                      border: "1px solid #fecaca",
                                      borderRadius: "4px",
                                      padding: "4px 10px",
                                      cursor: "pointer",
                                      fontSize: "12px",
                                      fontWeight: 600,
                                      color: "#dc2626",
                                    }}
                                  >
                                    🗑️
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ══ ITEM SUMMARY TAB (INLINE) ══ */}
        {activeTab === "Item" &&
          (() => {
            const { boq, other } = buildItemSummary(boqItems, entries);
            const boqSum = summarySectionTotals(boq);
            const otherSum = summarySectionTotals(other);
            const grandTotal = boqSum.price + otherSum.price;
            const pendingTotal = boqSum.pending + otherSum.pending;

            const multiKeys = [
              ...boq
                .filter((g) => g.rows.length > 1)
                .map((g) => `boq:${g.key}`),
              ...other
                .filter((g) => g.rows.length > 1)
                .map((g) => `other:${g.key}`),
            ];

            const toggleRow = (k: string) =>
              setOpenSummaryRows((prev) => {
                const next = new Set(prev);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                return next;
              });

            const renderPriceCell = (
              price: number,
              entriesCount: number,
              pending: number,
            ) => {
              if (entriesCount === 0)
                return <span style={{ color: "#9ca3af" }}>—</span>;
              if (price === 0 && pending === entriesCount) {
                return (
                  <span style={{ color: "#9ca3af", fontStyle: "italic" }}>
                    Pending invoice
                  </span>
                );
              }
              return (
                <span>
                  <strong>{fmtSummaryMoney(price)}</strong>
                  {pending > 0 && (
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#b45309",
                        fontWeight: 400,
                      }}
                    >
                      {pending} invoice{pending > 1 ? "s" : ""} pending
                    </div>
                  )}
                </span>
              );
            };

            const renderActualCell = (
              actual: number,
              boqQty: number | null,
            ) => (
              <span>
                <strong>{fmtSummaryQty(actual)}</strong>
                {boqQty !== null && actual > boqQty && (
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#dc2626",
                      fontWeight: 600,
                    }}
                  >
                    +{fmtSummaryQty(actual - boqQty)} over BOQ
                  </div>
                )}
              </span>
            );

            const renderSummaryCard = (
              label: string,
              value: string,
              color = "#111827",
              sub?: string,
            ) => (
              <div
                style={{
                  flex: "1 1 190px",
                  background: "#fff",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "14px 18px",
                }}
              >
                <div
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    color: "#6b7280",
                    textTransform: "uppercase",
                    marginBottom: "6px",
                  }}
                >
                  {label}
                </div>
                <div style={{ fontSize: "22px", fontWeight: 700, color }}>
                  {value}
                </div>
                {sub && (
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#6b7280",
                      marginTop: "3px",
                    }}
                  >
                    {sub}
                  </div>
                )}
              </div>
            );

            const renderSummarySection = (
              section: "boq" | "other",
              groups: SummaryGroup[],
              title: string,
              color: string,
              subtotal: number,
            ) => (
              <>
                <tr>
                  <td
                    colSpan={8}
                    style={td({
                      background: section === "boq" ? "#f3f4f6" : "#fef2f2",
                      color,
                      fontWeight: 700,
                      fontSize: "12px",
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                    })}
                  >
                    {title}
                  </td>
                </tr>
                {groups.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      style={td({
                        textAlign: "center",
                        color: "#9ca3af",
                        padding: "24px",
                      })}
                    >
                      Nothing here yet.
                    </td>
                  </tr>
                ) : (
                  groups.map((g, idx) => {
                    const t = summaryGroupTotals(g);
                    const multi = g.rows.length > 1;
                    const k = `${section}:${g.key}`;
                    const isOpen = openSummaryRows.has(k);
                    const single = g.rows[0];
                    const partNos = Array.from(
                      new Set(g.rows.map((r) => r.partNo).filter(Boolean)),
                    );
                    const descs = Array.from(
                      new Set(g.rows.flatMap((r) => Array.from(r.descs))),
                    );
                    const descText = descs.join("; ");

                    return (
                      <React.Fragment key={k}>
                        <tr
                          style={{
                            color,
                            cursor: multi ? "pointer" : "default",
                          }}
                          onClick={multi ? () => toggleRow(k) : undefined}
                          onMouseEnter={(e) =>
                            (e.currentTarget.style.background = "#f9fafb")
                          }
                          onMouseLeave={(e) =>
                            (e.currentTarget.style.background = "transparent")
                          }
                        >
                          <td
                            style={td({ textAlign: "center", width: "50px" })}
                          >
                            {idx + 1}
                          </td>
                          <td style={td({ fontWeight: 600 })}>
                            {multi && (
                              <span
                                style={{
                                  display: "inline-block",
                                  marginRight: "8px",
                                  transition: "transform 0.2s",
                                  transform: isOpen ? "rotate(90deg)" : "none",
                                  fontSize: "11px",
                                }}
                              >
                                ▶
                              </span>
                            )}
                            {g.name}
                          </td>
                          <td style={td()}>
                            {multi
                              ? `${g.rows.length} specifications`
                              : single.spec || "—"}
                          </td>
                          <td style={td()}>
                            {partNos.length === 1
                              ? partNos[0]
                              : partNos.length > 1
                                ? "Multiple"
                                : "—"}
                          </td>
                          <td
                            style={td({
                              maxWidth: "280px",
                              overflowWrap: "anywhere",
                            })}
                            title={descText}
                          >
                            {descText
                              ? descText.length > 90
                                ? `${descText.slice(0, 90)}…`
                                : descText
                              : "—"}
                          </td>
                          <td style={td({ textAlign: "right" })}>
                            {t.boqQty === null ? "—" : fmtSummaryQty(t.boqQty)}
                          </td>
                          <td style={td({ textAlign: "right" })}>
                            {renderActualCell(t.actualQty, t.boqQty)}
                          </td>
                          <td style={td({ textAlign: "right" })}>
                            {renderPriceCell(t.price, t.entries, t.pending)}
                          </td>
                        </tr>

                        {multi &&
                          isOpen &&
                          g.rows.map((r) => (
                            <tr
                              key={r.key}
                              style={{ color, background: "#fafafa" }}
                            >
                              <td style={td()}></td>
                              <td
                                style={td({
                                  paddingLeft: "40px",
                                  color: "#6b7280",
                                })}
                              >
                                ↳ {g.name}
                              </td>
                              <td style={td()}>{r.spec || "—"}</td>
                              <td style={td()}>{r.partNo || "—"}</td>
                              <td
                                style={td({
                                  maxWidth: "280px",
                                  overflowWrap: "anywhere",
                                })}
                              >
                                {Array.from(r.descs).join("; ") || "—"}
                              </td>
                              <td style={td({ textAlign: "right" })}>
                                {r.boqQty === null
                                  ? "—"
                                  : fmtSummaryQty(r.boqQty)}
                              </td>
                              <td style={td({ textAlign: "right" })}>
                                {renderActualCell(r.actualQty, r.boqQty)}
                              </td>
                              <td style={td({ textAlign: "right" })}>
                                {renderPriceCell(r.price, r.entries, r.pending)}
                              </td>
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })
                )}
                <tr>
                  <td
                    colSpan={7}
                    style={td({
                      textAlign: "right",
                      fontWeight: 700,
                      color,
                      background: "#f9fafb",
                    })}
                  >
                    {section === "boq"
                      ? "Total amount (items in BOQ)"
                      : "Total amount (items not in BOQ)"}
                  </td>
                  <td
                    style={td({
                      textAlign: "right",
                      fontWeight: 700,
                      color,
                      background: "#f9fafb",
                    })}
                  >
                    {fmtSummaryMoney(subtotal)}
                  </td>
                </tr>
              </>
            );

            if (boqItems.length === 0 && entries.length === 0) {
              return (
                <div
                  style={{
                    padding: "40px",
                    textAlign: "center",
                    color: "#9ca3af",
                    background: "#fff",
                    border: "1px solid #e5e7eb",
                    borderRadius: "12px",
                  }}
                >
                  Nothing to summarise yet. Add BOQ items and purchasing entries
                  first.
                </div>
              );
            }

            return (
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <div>
                    <h3
                      style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}
                    >
                      Item Summary
                    </h3>
                    <p
                      style={{
                        margin: "2px 0 0",
                        fontSize: "12px",
                        color: "#6b7280",
                      }}
                    >
                      Updates automatically from the BOQ list and the invoices
                      entered.
                    </p>
                  </div>
                  {multiKeys.length > 0 && (
                    <button
                      className="btn-back"
                      onClick={() =>
                        setOpenSummaryRows(
                          openSummaryRows.size >= multiKeys.length
                            ? new Set()
                            : new Set(multiKeys),
                        )
                      }
                    >
                      {openSummaryRows.size >= multiKeys.length
                        ? "Collapse all"
                        : "Expand all"}
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "12px",
                    flexWrap: "wrap",
                    marginBottom: "16px",
                  }}
                >
                  {renderSummaryCard(
                    "Total BOQ amount",
                    fmtSummaryMoney(boqSum.price),
                    BOQ_TEXT_COLOR,
                  )}
                  {renderSummaryCard(
                    "Not in BOQ",
                    fmtSummaryMoney(otherSum.price),
                    NON_BOQ_TEXT_COLOR,
                  )}
                  {renderSummaryCard(
                    "Grand total",
                    fmtSummaryMoney(grandTotal),
                    "#0891b2",
                  )}
                  {renderSummaryCard(
                    "Invoices pending",
                    String(pendingTotal),
                    pendingTotal > 0 ? "#b45309" : "#16a34a",
                    boqSum.over > 0
                      ? `${boqSum.over} BOQ item${boqSum.over > 1 ? "s" : ""} over quantity`
                      : undefined,
                  )}
                </div>

                <div
                  style={{
                    background: "#fff",
                    borderRadius: "12px",
                    border: "1px solid #e5e7eb",
                    overflow: "auto",
                  }}
                >
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr>
                        <th
                          style={{ ...th, width: "50px", textAlign: "center" }}
                        >
                          No
                        </th>
                        <th style={th}>Item</th>
                        <th style={th}>Specification</th>
                        <th style={th}>Part No</th>
                        <th style={th}>Description</th>
                        <th style={{ ...th, textAlign: "right" }}>BOQ Qty</th>
                        <th style={{ ...th, textAlign: "right" }}>
                          Actual Qty
                        </th>
                        <th style={{ ...th, textAlign: "right" }}>
                          Price (Invoice Amount)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {renderSummarySection(
                        "boq",
                        boq,
                        "Items in BOQ",
                        BOQ_TEXT_COLOR,
                        boqSum.price,
                      )}
                      {other.length > 0 &&
                        renderSummarySection(
                          "other",
                          other,
                          "Items not in BOQ",
                          NON_BOQ_TEXT_COLOR,
                          otherSum.price,
                        )}
                      <tr>
                        <td
                          colSpan={7}
                          style={td({
                            textAlign: "right",
                            fontWeight: 800,
                            fontSize: "14px",
                            background: "#ecfeff",
                            borderBottom: "none",
                          })}
                        >
                          GRAND TOTAL
                        </td>
                        <td
                          style={td({
                            textAlign: "right",
                            fontWeight: 800,
                            fontSize: "14px",
                            background: "#ecfeff",
                            borderBottom: "none",
                          })}
                        >
                          {fmtSummaryMoney(grandTotal)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

export default CustomerPurchasingDashboard;
