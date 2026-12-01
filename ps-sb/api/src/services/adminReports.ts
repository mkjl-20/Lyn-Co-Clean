export type AdminReportType = "overview" | "revenue" | "services" | "visits" | "service-log";
export type AdminReportRow = Record<string, string | number | null>;

interface QueueEntryService {
  status: string;
  started_at?: string | null;
  service_started_at?: string | null;
  completed_at?: string | null;
  services?: { name: string } | { name: string }[] | null;
}

export interface AdminReportVisit {
  id: string;
  ticket_number?: number | string | null;
  customer_name?: string | null;
  status: string;
  arrival_type: string;
  created_at: string;
  queue_entry_services?: QueueEntryService[] | null;
}

export interface AdminReportAdjustment {
  adjustment_type: string;
  amount: number | string;
  status: string;
}

export interface AdminReportTransaction {
  id: string;
  queue_entry_id: string;
  total_amount: number | string;
  discount_amount: number | string;
  payment_method: string;
  created_at: string;
  adjustments?: AdminReportAdjustment[] | null;
}

export interface AdminReport {
  reportType: AdminReportType;
  from: string;
  to: string;
  visits: number;
  completed: number;
  noShowRate: number;
  appointments: number;
  transactions: number;
  revenue: number;
  discounts: number;
  revenueByPaymentMethod: { paymentMethod: string; amount: number }[];
  rows: AdminReportRow[];
}

const REPORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function isAdminReportType(value: unknown): value is AdminReportType {
  return value === "overview"
    || value === "revenue"
    || value === "services"
    || value === "visits"
    || value === "service-log";
}

function reportDate(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "Unknown date" : REPORT_DATE_FORMATTER.format(date);
}

function amount(value: number | string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function serviceName(service: QueueEntryService["services"]) {
  const item = Array.isArray(service) ? service[0] : service;
  return item?.name ?? "Service";
}

function netAmount(transaction: AdminReportTransaction) {
  const adjustments = transaction.adjustments ?? [];
  if (adjustments.some((adjustment) => adjustment.status === "approved" && adjustment.adjustment_type === "void")) {
    return 0;
  }
  const refunded = adjustments
    .filter((adjustment) => adjustment.status === "approved" && adjustment.adjustment_type === "refund")
    .reduce((sum, adjustment) => sum + amount(adjustment.amount), 0);
  return roundMoney(Math.max(0, amount(transaction.total_amount) - refunded));
}

export function buildAdminReport(
  reportType: AdminReportType,
  from: string,
  to: string,
  visits: AdminReportVisit[],
  transactions: AdminReportTransaction[],
): AdminReport {
  const completed = visits.filter((visit) => visit.status === "completed").length;
  const noShows = visits.filter((visit) => visit.status === "no_show").length;
  const appointments = visits.filter((visit) => visit.arrival_type === "appointment").length;
  const paidTransactions = transactions
    .map((transaction) => ({ transaction, netAmount: netAmount(transaction) }))
    .filter(({ netAmount: net }) => net > 0);
  const revenue = roundMoney(paidTransactions.reduce((sum, item) => sum + item.netAmount, 0));
  const discounts = roundMoney(paidTransactions.reduce((sum, item) => sum + amount(item.transaction.discount_amount), 0));
  const paymentTotals = new Map<string, number>();
  for (const { transaction, netAmount: net } of paidTransactions) {
    paymentTotals.set(transaction.payment_method, (paymentTotals.get(transaction.payment_method) ?? 0) + net);
  }

  const dailyVisits = new Map<string, { visits: number; completed: number; noShows: number; appointments: number }>();
  for (const visit of visits) {
    const date = reportDate(visit.created_at);
    const totals = dailyVisits.get(date) ?? { visits: 0, completed: 0, noShows: 0, appointments: 0 };
    totals.visits += 1;
    if (visit.status === "completed") totals.completed += 1;
    if (visit.status === "no_show") totals.noShows += 1;
    if (visit.arrival_type === "appointment") totals.appointments += 1;
    dailyVisits.set(date, totals);
  }

  const dailyRevenue = new Map<string, { revenue: number; discounts: number; transactions: number }>();
  for (const { transaction, netAmount: net } of paidTransactions) {
    const date = reportDate(transaction.created_at);
    const totals = dailyRevenue.get(date) ?? { revenue: 0, discounts: 0, transactions: 0 };
    totals.revenue = roundMoney(totals.revenue + net);
    totals.discounts = roundMoney(totals.discounts + amount(transaction.discount_amount));
    totals.transactions += 1;
    dailyRevenue.set(date, totals);
  }

  const services = new Map<string, { bookings: number; completed: number }>();
  for (const visit of visits) {
    for (const item of visit.queue_entry_services ?? []) {
      const name = serviceName(item.services);
      const totals = services.get(name) ?? { bookings: 0, completed: 0 };
      totals.bookings += 1;
      if (item.status === "completed") totals.completed += 1;
      services.set(name, totals);
    }
  }

  const transactionsByVisit = new Map(transactions.map((transaction) => [transaction.queue_entry_id, transaction]));
  let rows: AdminReportRow[];
  switch (reportType) {
    case "revenue":
      rows = [...dailyRevenue.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, totals]) => ({ date, ...totals }));
      break;
    case "services":
      rows = [...services.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([service, totals]) => ({ service, ...totals }));
      break;
    case "visits":
      rows = [...dailyVisits.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, totals]) => ({ date, ...totals }));
      break;
    case "service-log":
      rows = visits.map((visit) => {
        const serviceItems = visit.queue_entry_services ?? [];
        const transaction = transactionsByVisit.get(visit.id);
        return {
          date: reportDate(visit.created_at),
          ticketNumber: visit.ticket_number ?? null,
          customer: visit.customer_name ?? "Guest",
          services: serviceItems.map((item) => serviceName(item.services)).join(", ") || "—",
          status: visit.status,
          serviceStartedAt: serviceItems.map((item) => item.service_started_at ?? item.started_at ?? "").filter(Boolean).join(", ") || null,
          serviceCompletedAt: serviceItems.map((item) => item.completed_at ?? "").filter(Boolean).join(", ") || null,
          transactionAmount: transaction ? netAmount(transaction) : null,
          paymentMethod: transaction?.payment_method ?? null,
        };
      }).sort((left, right) => String(left.date).localeCompare(String(right.date)));
      break;
    default:
      rows = [{
        visits: visits.length,
        completed,
        noShows,
        appointments,
        transactions: paidTransactions.length,
        revenue,
        discounts,
      }];
  }

  return {
    reportType,
    from,
    to,
    visits: visits.length,
    completed,
    noShowRate: visits.length ? Math.round((noShows / visits.length) * 1000) / 10 : 0,
    appointments,
    transactions: paidTransactions.length,
    revenue,
    discounts,
    revenueByPaymentMethod: [...paymentTotals.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([paymentMethod, total]) => ({ paymentMethod, amount: roundMoney(total) })),
    rows,
  };
}
