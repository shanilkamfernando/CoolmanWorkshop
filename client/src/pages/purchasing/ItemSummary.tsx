import React, { useState } from "react";

// ── Minimal shapes this tab needs (the dashboard's BOQItem / Entry fit these) ──
interface SummaryBOQItem {
  id: number;
  item_name: string;
  specification: string | null;
  part_number: string | null;
  available_quantity: number;
  boq_quantity: number;
}
interface SummaryEntry {
  id: number;
  entry_type: string;
  boq_item_id: number | null;
  product: string;
  specification: string | null;
  part_number: string | null;
  description: string | null;
  required_quantity: number;
  approved: boolean;
  approved_quantity: string | null;
  invoice_amount: string | null;
}

interface Row {
  key: string;
  spec: string;
  partNo: string;
  boqQty: number | null; // null = not in BOQ
  actualQty: number;
  price: number;
  entries: number;
  pending: number; // entries without an invoice amount yet
  descs: Set<string>;
}
interface Group {
  key: string;
  name: string;
  rows: Row[];
}

const BOQ_COLOR = "#111827";
const NON_BOQ_COLOR = "#dc2626";
const SHORTAGE_MARK = "Shortage from BOQ stock";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const num = (v: any) => {
  const n = parseFloat(String(v ?? ""));
  return isNaN(n) ? 0 : n;
};
const fmtQty = (n: number) => String(Number(n.toFixed(2)));
const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

// Actual quantity = what was approved, or what was requested if not approved yet
const entryQty = (e: SummaryEntry) =>
  e.approved && String(e.approved_quantity ?? "").trim() !== ""
    ? num(e.approved_quantity)
    : num(e.required_quantity);

const hasInvoice = (e: SummaryEntry) =>
  e.invoice_amount !== null &&
  e.invoice_amount !== undefined &&
  String(e.invoice_amount).trim() !== "";

const cleanDesc = (d: string | null) =>
  (d || "").replace(/\s*—?\s*Shortage from BOQ stock\s*$/i, "").trim();

const newRow = (
  key: string,
  spec: string,
  partNo: string,
  boqQty: number | null,
): Row => ({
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

const applyEntry = (row: Row, e: SummaryEntry) => {
  row.actualQty += entryQty(e);
  row.entries += 1;
  if (hasInvoice(e)) row.price += num(e.invoice_amount);
  else row.pending += 1;
  const d = cleanDesc(e.description);
  if (d) row.descs.add(d);
  if (!row.partNo && e.part_number) row.partNo = e.part_number;
};

// Everything is calculated from the BOQ list and the entries: nothing to type in.
const buildSummary = (items: SummaryBOQItem[], entries: SummaryEntry[]) => {
  const boqGroups = new Map<string, Group>();
  const rowByItemId = new Map<number, Row>();

  [...items]
    .sort(
      (a, b) =>
        a.item_name.localeCompare(b.item_name) ||
        (a.specification || "").localeCompare(b.specification || ""),
    )
    .forEach((item) => {
      const k = norm(item.item_name);
      let g = boqGroups.get(k);
      if (!g) {
        g = { key: k, name: item.item_name.trim(), rows: [] };
        boqGroups.set(k, g);
      }
      // BOQ qty: the quantity stored on the BOQ item
      const boq =
        num(item.boq_quantity) > 0
          ? num(item.boq_quantity)
          : num(item.available_quantity);
      const row = newRow(
        `b${item.id}`,
        item.specification || "",
        item.part_number || "",
        boq,
      );
      g.rows.push(row);
      rowByItemId.set(item.id, row);
    });

  const otherGroups = new Map<string, Group>();

  entries.forEach((e) => {
    let row: Row | undefined;

    // 1. BOQ entries belong to their BOQ item
    if (e.boq_item_id != null) row = rowByItemId.get(e.boq_item_id);

    // 2. Shortage rows belong to the same BOQ product
    if (
      !row &&
      e.entry_type === "non_boq" &&
      (e.description || "").includes(SHORTAGE_MARK)
    ) {
      const g = boqGroups.get(norm(e.product));
      if (g)
        row =
          g.rows.find((r) => norm(r.spec) === norm(e.specification)) ??
          g.rows[0];
    }

    // 3. Everything else is "not in BOQ"
    if (!row) {
      const k = norm(e.product);
      let g = otherGroups.get(k);
      if (!g) {
        g = { key: k, name: e.product.trim(), rows: [] };
        otherGroups.set(k, g);
      }
      const rk = `o${norm(e.specification)}`;
      let r = g.rows.find((x) => x.key === rk);
      if (!r) {
        r = newRow(rk, e.specification || "", e.part_number || "", null);
        g.rows.push(r);
      }
      row = r;
    }

    applyEntry(row, e);
  });

  const sortByName = (a: Group, b: Group) => a.name.localeCompare(b.name);
  return {
    boq: Array.from(boqGroups.values()).sort(sortByName),
    other: Array.from(otherGroups.values()).sort(sortByName),
  };
};

const groupTotals = (g: Group) => ({
  boqQty: g.rows.every((r) => r.boqQty !== null)
    ? g.rows.reduce((s, r) => s + (r.boqQty || 0), 0)
    : null,
  actualQty: g.rows.reduce((s, r) => s + r.actualQty, 0),
  price: g.rows.reduce((s, r) => s + r.price, 0),
  entries: g.rows.reduce((s, r) => s + r.entries, 0),
  pending: g.rows.reduce((s, r) => s + r.pending, 0),
});

const sectionTotals = (groups: Group[]) =>
  groups.reduce(
    (acc, g) => {
      const t = groupTotals(g);
      return {
        price: acc.price + t.price,
        pending: acc.pending + t.pending,
        over: acc.over + (t.boqQty !== null && t.actualQty > t.boqQty ? 1 : 0),
      };
    },
    { price: 0, pending: 0, over: 0 },
  );

const th: React.CSSProperties = {
  padding: "10px 14px",
  fontSize: "12px",
  fontWeight: 600,
  color: "#374151",
  background: "#f9fafb",
  textAlign: "left",
  borderBottom: "1px solid #e5e7eb",
  whiteSpace: "nowrap",
};
const td = (extra?: React.CSSProperties): React.CSSProperties => ({
  padding: "10px 14px",
  fontSize: "13px",
  borderBottom: "1px solid #f3f4f6",
  verticalAlign: "top",
  ...extra,
});

const ItemSummary = ({
  boqItems,
  entries,
}: {
  boqItems: SummaryBOQItem[];
  entries: SummaryEntry[];
}) => {
  const [open, setOpen] = useState<Set<string>>(new Set());

  const { boq, other } = buildSummary(boqItems, entries);
  const boqSum = sectionTotals(boq);
  const otherSum = sectionTotals(other);
  const grandTotal = boqSum.price + otherSum.price;
  const pendingTotal = boqSum.pending + otherSum.pending;

  const multiKeys = [
    ...boq.filter((g) => g.rows.length > 1).map((g) => `boq:${g.key}`),
    ...other.filter((g) => g.rows.length > 1).map((g) => `other:${g.key}`),
  ];
  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const priceCell = (price: number, entriesCount: number, pending: number) => {
    if (entriesCount === 0) return <span style={{ color: "#9ca3af" }}>—</span>;
    if (price === 0 && pending === entriesCount)
      return (
        <span style={{ color: "#9ca3af", fontStyle: "italic" }}>
          Pending invoice
        </span>
      );
    return (
      <span>
        <strong>{fmtMoney(price)}</strong>
        {pending > 0 && (
          <div style={{ fontSize: "11px", color: "#b45309", fontWeight: 400 }}>
            {pending} invoice{pending > 1 ? "s" : ""} pending
          </div>
        )}
      </span>
    );
  };

  const actualCell = (actual: number, boqQty: number | null) => (
    <span>
      <strong>{fmtQty(actual)}</strong>
      {boqQty !== null && actual > boqQty && (
        <div style={{ fontSize: "11px", color: "#dc2626", fontWeight: 600 }}>
          +{fmtQty(actual - boqQty)} over BOQ
        </div>
      )}
    </span>
  );

  const renderSection = (
    section: "boq" | "other",
    groups: Group[],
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
          const t = groupTotals(g);
          const multi = g.rows.length > 1;
          const k = `${section}:${g.key}`;
          const isOpen = open.has(k);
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
                style={{ color, cursor: multi ? "pointer" : "default" }}
                onClick={multi ? () => toggle(k) : undefined}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "#f9fafb")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                <td style={td({ textAlign: "center", width: "50px" })}>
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
                  style={td({ maxWidth: "280px", overflowWrap: "anywhere" })}
                  title={descText}
                >
                  {descText
                    ? descText.length > 90
                      ? `${descText.slice(0, 90)}…`
                      : descText
                    : "—"}
                </td>
                <td style={td({ textAlign: "right" })}>
                  {t.boqQty === null ? "—" : fmtQty(t.boqQty)}
                </td>
                <td style={td({ textAlign: "right" })}>
                  {actualCell(t.actualQty, t.boqQty)}
                </td>
                <td style={td({ textAlign: "right" })}>
                  {priceCell(t.price, t.entries, t.pending)}
                </td>
              </tr>

              {multi &&
                isOpen &&
                g.rows.map((r) => (
                  <tr key={r.key} style={{ color, background: "#fafafa" }}>
                    <td style={td()}></td>
                    <td style={td({ paddingLeft: "40px", color: "#6b7280" })}>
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
                      {r.boqQty === null ? "—" : fmtQty(r.boqQty)}
                    </td>
                    <td style={td({ textAlign: "right" })}>
                      {actualCell(r.actualQty, r.boqQty)}
                    </td>
                    <td style={td({ textAlign: "right" })}>
                      {priceCell(r.price, r.entries, r.pending)}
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
          {fmtMoney(subtotal)}
        </td>
      </tr>
    </>
  );

  const card = (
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
      <div style={{ fontSize: "22px", fontWeight: 700, color }}>{value}</div>
      {sub && (
        <div style={{ fontSize: "11px", color: "#6b7280", marginTop: "3px" }}>
          {sub}
        </div>
      )}
    </div>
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
        Nothing to summarise yet. Add BOQ items and purchasing entries first.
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
          <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>
            Item Summary
          </h3>
          <p style={{ margin: "2px 0 0", fontSize: "12px", color: "#6b7280" }}>
            Updates automatically from the BOQ list and the invoices entered.
          </p>
        </div>
        {multiKeys.length > 0 && (
          <button
            className="btn-back"
            onClick={() =>
              setOpen(
                open.size >= multiKeys.length ? new Set() : new Set(multiKeys),
              )
            }
          >
            {open.size >= multiKeys.length ? "Collapse all" : "Expand all"}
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
        {card("Total BOQ amount", fmtMoney(boqSum.price), BOQ_COLOR)}
        {card("Not in BOQ", fmtMoney(otherSum.price), NON_BOQ_COLOR)}
        {card("Grand total", fmtMoney(grandTotal), "#0891b2")}
        {card(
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
              <th style={{ ...th, width: "50px", textAlign: "center" }}>No</th>
              <th style={th}>Item</th>
              <th style={th}>Specification</th>
              <th style={th}>Part No</th>
              <th style={th}>Description</th>
              <th style={{ ...th, textAlign: "right" }}>BOQ Qty</th>
              <th style={{ ...th, textAlign: "right" }}>Actual Qty</th>
              <th style={{ ...th, textAlign: "right" }}>
                Price (Invoice Amount)
              </th>
            </tr>
          </thead>
          <tbody>
            {renderSection("boq", boq, "Items in BOQ", BOQ_COLOR, boqSum.price)}
            {other.length > 0 &&
              renderSection(
                "other",
                other,
                "Items not in BOQ",
                NON_BOQ_COLOR,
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
                {fmtMoney(grandTotal)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ItemSummary;
