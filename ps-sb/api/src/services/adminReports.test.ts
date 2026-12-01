import assert from "node:assert/strict";
import test from "node:test";
import { buildAdminReport, isAdminReportType } from "./adminReports.js";

const visits = [
  {
    id: "visit-1",
    ticket_number: 12,
    customer_name: "Customer One",
    status: "completed",
    arrival_type: "appointment",
    created_at: "2026-11-17T02:00:00.000Z",
    queue_entry_services: [
      { status: "completed", started_at: "2026-11-17T02:10:00.000Z", completed_at: "2026-11-17T02:40:00.000Z", services: { name: "Haircut" } },
    ],
  },
  {
    id: "visit-2",
    status: "no_show",
    arrival_type: "walk_in",
    created_at: "2026-11-17T03:00:00.000Z",
    queue_entry_services: [],
  },
];

const transactions = [
  {
    id: "transaction-1",
    queue_entry_id: "visit-1",
    total_amount: 100,
    discount_amount: 10,
    payment_method: "cash",
    created_at: "2026-11-17T02:50:00.000Z",
    adjustments: [{ adjustment_type: "refund", amount: 20, status: "approved" }],
  },
  {
    id: "transaction-2",
    queue_entry_id: "visit-2",
    total_amount: 50,
    discount_amount: 0,
    payment_method: "card",
    created_at: "2026-11-17T03:10:00.000Z",
    adjustments: [{ adjustment_type: "void", amount: 50, status: "approved" }],
  },
];

test("report builder returns a complete empty report contract", () => {
  const report = buildAdminReport("overview", "2026-11-01T00:00:00.000Z", "2026-11-17T23:59:59.999Z", [], []);

  assert.equal(report.reportType, "overview");
  assert.equal(report.noShowRate, 0);
  assert.deepEqual(report.rows, [{
    visits: 0,
    completed: 0,
    noShows: 0,
    appointments: 0,
    transactions: 0,
    revenue: 0,
    discounts: 0,
  }]);
  assert.ok(Array.isArray(report.rows));
});

test("service log and revenue reports include their rows and net adjustment amounts", () => {
  const revenue = buildAdminReport("revenue", "from", "to", visits, transactions);
  const serviceLog = buildAdminReport("service-log", "from", "to", visits, transactions);
  const services = buildAdminReport("services", "from", "to", visits, transactions);

  assert.equal(revenue.transactions, 1);
  assert.equal(revenue.revenue, 80);
  assert.equal(revenue.noShowRate, 50);
  assert.deepEqual(revenue.rows[0], {
    date: "2026-11-17",
    revenue: 80,
    discounts: 10,
    transactions: 1,
  });
  assert.equal(serviceLog.rows[0].services, "Haircut");
  assert.equal(serviceLog.rows[0].transactionAmount, 80);
  assert.deepEqual(services.rows, [{ service: "Haircut", bookings: 1, completed: 1 }]);
});

test("report type validation rejects unsupported report shapes", () => {
  assert.equal(isAdminReportType("visits"), true);
  assert.equal(isAdminReportType("staff"), false);
});
