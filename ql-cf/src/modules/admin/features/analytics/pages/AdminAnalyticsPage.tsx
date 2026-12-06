import { useCallback, useEffect, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download } from "lucide-react";
import { calculateHybridForecast } from "@/modules/admin/features/analytics/forecasting/forecastMath";
import { downloadCsvReport, type ReportRow } from "@/modules/admin/features/reports/services/reportExporter";
import {
  fetchAnalyticsForecast,
  type AnalyticsSnapshot,
  type HybridForecast,
  type MonthlyForecast,
  type ForecastAccuracy,
  type StaffingRecommendation,
  type ImportedDemandScenario,
  type ServiceDurationSummary,
} from "../services/forecastService";
import { AdminPageLayout } from "../../../components/AdminPageLayout";
import { DashboardSkeletonGrid } from "@/shared/components/DashboardSkeletonGrid";
import { DownloadFeedback, type DownloadFeedbackState } from "../../../components/DownloadFeedback";
import { PaginationControls } from "@/shared/components/PaginationControls";
import { paginateItems } from "@/shared/lib/pagination";
import { ForecastDatasetImportPanel } from "../components/ForecastDatasetImportPanel";
import { ForecastEventsPanel } from "../components/ForecastEventsPanel";
import {
  analyticsDateRangePresets,
  getAnalyticsPresetRange,
  getInclusiveAnalyticsDayCount,
  getMatchingAnalyticsPreset,
  toDateInputValue,
  type AnalyticsDateRangePreset,
} from "../services/analyticsDateRange";
import { useFeedback } from "@/shared/components/FeedbackContext";

type AnalyticsTab = "overview" | "demand" | "events" | "staffing" | "accuracy" | "training";

const analyticsTabs: { id: AnalyticsTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "demand", label: "Demand forecast" },
  { id: "events", label: "Seasonal events" },
  { id: "staffing", label: "Staffing" },
  { id: "accuracy", label: "Accuracy" },
  { id: "training", label: "Model data" },
];

function formatAnalyticsDate(value: string) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function getManilaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatAnalyticsRange(from: string, to: string) {
  const formattedFrom = formatAnalyticsDate(from);
  return from === to ? formattedFrom : `${formattedFrom} – ${formatAnalyticsDate(to)}`;
}

function buildCalendarCells(month: Date) {
  const start = new Date(month.getFullYear(), month.getMonth(), 1);
  const firstWeekday = start.getDay();
  const gridStart = new Date(start);
  gridStart.setDate(start.getDate() - firstWeekday);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    return date;
  });
}

export function AdminAnalyticsPage() {
  const { confirm } = useFeedback();
  const [stats, setStats] = useState<AnalyticsSnapshot | null>(null);
  const [forecast, setForecast] = useState<HybridForecast | null>(null);
  const [staffingRecommendations, setStaffingRecommendations] = useState<StaffingRecommendation[]>([]);
  const [importedDemandScenario, setImportedDemandScenario] = useState<ImportedDemandScenario | null>(null);
  const [serviceDurationReport, setServiceDurationReport] = useState<ServiceDurationSummary[]>([]);
  const [monthlyForecast, setMonthlyForecast] = useState<MonthlyForecast | null>(null);
  const [averageServiceMinutes, setAverageServiceMinutes] = useState(30);
  const [forecastAccuracy, setForecastAccuracy] = useState<ForecastAccuracy | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [evaluationStatus, setEvaluationStatus] = useState("");
  const [isRecordingEvaluation, setIsRecordingEvaluation] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [analyticsPeriod] = useState<"day" | "week" | "month" | "year">("day");
  const [analyticsDate, setAnalyticsDate] = useState(getManilaToday);
  const [analyticsRange, setAnalyticsRange] = useState<{ from: string; to: string } | null>(null);
  const [pendingFromDate, setPendingFromDate] = useState("");
  const [pendingToDate, setPendingToDate] = useState("");
  const [rangeAnchorDate, setRangeAnchorDate] = useState("");
  const [hoverDate, setHoverDate] = useState("");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(`${getManilaToday()}T12:00:00`));
  const [reportRange, setReportRange] = useState<{ period: string; from: string; to: string } | null>(null);
  const [eventCalendarAvailable, setEventCalendarAvailable] = useState(true);
  const [eventDemandMultiplier, setEventDemandMultiplier] = useState(1);
  const [forecastEventNames, setForecastEventNames] = useState<string[]>([]);
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const [downloadState, setDownloadState] = useState<DownloadFeedbackState>({ status: "idle" });
  const [staffingPage, setStaffingPage] = useState(1);
  const [monthlyForecastPage, setMonthlyForecastPage] = useState(1);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>("overview");
  const activeTabLabel = analyticsTabs.find((tab) => tab.id === activeTab)?.label ?? "Overview";
  const manilaToday = getManilaToday();
  const appliedFromDate = analyticsRange?.from ?? analyticsDate;
  const appliedToDate = analyticsRange?.to ?? analyticsDate;

  async function recordWaitEvaluation() {
    setIsRecordingEvaluation(true);
    setEvaluationStatus("");
    try {
      const { reportRange, forecastAccuracy } = await fetchAnalyticsForecast(
        analyticsPeriod, analyticsDate, analyticsRange ?? undefined, false, true,
      );
      setEvaluationStatus(`Recorded ${forecastAccuracy.sampleCount} matched visits for ${reportRange.from} to ${reportRange.to} in Audit Logs.`);
    } catch (error) {
      setEvaluationStatus(error instanceof Error ? error.message : "Unable to record the wait evaluation.");
    } finally {
      setIsRecordingEvaluation(false);
    }
  }
  const appliedPreset = getMatchingAnalyticsPreset(appliedFromDate, appliedToDate, manilaToday);
  const pendingPreset = pendingFromDate && pendingToDate && !rangeAnchorDate
    ? getMatchingAnalyticsPreset(pendingFromDate, pendingToDate, manilaToday)
    : "custom";
  const activeDateField = rangeAnchorDate
    ? "to"
    : !pendingFromDate
      ? "from"
      : !pendingToDate
        ? "to"
        : null;
  const previewEndDate = rangeAnchorDate ? hoverDate || rangeAnchorDate : pendingToDate;
  const rangeStartDate = pendingFromDate && previewEndDate
    ? pendingFromDate <= previewEndDate ? pendingFromDate : previewEndDate
    : pendingFromDate;
  const rangeEndDate = pendingFromDate && previewEndDate
    ? pendingFromDate <= previewEndDate ? previewEndDate : pendingFromDate
    : pendingToDate;
  const loadAnalytics = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const data = await fetchAnalyticsForecast(analyticsPeriod, analyticsDate, analyticsRange ?? undefined, true);
      setStats(data.snapshot);
      setForecast(data.forecast);
      setStaffingRecommendations(data.staffingRecommendations);
      setImportedDemandScenario(data.importedDemandScenario ?? null);
      setServiceDurationReport(data.serviceDurationReport);
      setMonthlyForecast(data.monthlyForecast);
      setAverageServiceMinutes(data.averageServiceMinutes);
      setForecastAccuracy(data.forecastAccuracy);
      setReportRange(data.reportRange);
      setEventCalendarAvailable(data.eventAdjustment.available);
      setEventDemandMultiplier(data.eventAdjustment.demandMultiplier);
      setForecastEventNames(data.eventAdjustment.events.map((event) => event.title));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to load analytics.");
    } finally {
      setIsLoading(false);
    }
  }, [analyticsDate, analyticsPeriod, analyticsRange]);

  useEffect(() => {
    // Load the selected reporting window when it changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAnalytics();
  }, [loadAnalytics]);

  const maxHybrid = Math.max(1, ...(forecast?.hourly.map((h) => h.hybrid) ?? [1]));
  const paginatedStaffing = paginateItems(staffingRecommendations, staffingPage, 5);
  const paginatedMonthlyForecast = paginateItems(monthlyForecast?.forecast ?? [], monthlyForecastPage);
  const staffingByHour = new Map(staffingRecommendations.map((item) => [item.hour, item.recommendedStaff]));
  const demandTrend = forecast?.hourly.map((hour) => ({
    label: `${hour.hour}:00`,
    demand: hour.hybrid,
    staff: staffingByHour.get(hour.hour) ?? 0,
  })) ?? [];
  const maxDemand = Math.max(1, ...demandTrend.map((point) => point.demand));
  const maxStaff = Math.max(1, ...demandTrend.map((point) => point.staff));
  const staffingShortageHours = staffingRecommendations.filter((item) => item.staffingGap > 0).length;
  const hybridSummary = forecast ? calculateHybridForecast(forecast.hourly.map((hour) => hour.hybrid), {
    windowSize: 3,
    minimumDataPoints: 4,
  }) : null;

  async function handleExportCsv() {
    if (!forecast || !stats) {
      return;
    }
    if (!await confirm({
      title: "Export forecast report",
      message: "Prepare and download the forecast report as a CSV file?",
      confirmLabel: "Download CSV",
    })) return;
    setDownloadState({ status: "running", message: "Preparing forecast report…" });

    const reportRow = (section: string, values: Partial<ReportRow> = {}): ReportRow => ({
      section,
      period: reportRange?.period ?? analyticsPeriod,
      dateFrom: reportRange?.from ?? analyticsDate,
      dateTo: reportRange?.to ?? "",
      method: null,
      source: null,
      estimatedWaitMinutes: null,
      remainingMinutes: null,
      waiting: null,
      inService: null,
      completed: null,
      appointments: null,
      activeStaff: null,
      averageServiceMinutes: null,
      crowdAlert: null,
      eventDemandMultiplier: null,
      forecastEvents: null,
      observedNoShowRatePercent: null,
      observedNoShowCount: null,
      observedCompletedCount: null,
      waitMeanAbsoluteErrorMinutes: null,
      noShowProbabilityAvailable: null,
      noShowRiskNote: null,
      hour: null,
      forecastCustomers: null,
      recommendedStaff: null,
      staffingGap: null,
      serviceName: null,
      sampleCount: null,
      averageEstimatedMinutes: null,
      averageActualMinutes: null,
      averageDifferenceMinutes: null,
      meanAbsoluteErrorMinutes: null,
      forecastMonth: null,
      movingAverage: null,
      hybrid: null,
      ...values,
    });
    const outcomes = forecastAccuracy?.observedOutcomes;
    const rows: ReportRow[] = [
      reportRow("summary", {
        method: forecast.method,
        source: forecast.source,
        estimatedWaitMinutes: forecast.ewtMinutes,
        remainingMinutes: forecast.remainingMinutes,
        waiting: stats.waiting,
        inService: stats.inService,
        completed: stats.completedToday,
        appointments: stats.scheduledToday,
        activeStaff: stats.activeStaff,
        averageServiceMinutes,
        crowdAlert: forecast.crowdAlert,
        eventDemandMultiplier,
        forecastEvents: forecastEventNames.join("; "),
      }),
      reportRow("observed-no-show-and-accuracy", {
        observedNoShowRatePercent: outcomes?.noShowRate ?? null,
        observedNoShowCount: outcomes?.noShowCount ?? null,
        observedCompletedCount: outcomes?.completedCount ?? null,
        waitMeanAbsoluteErrorMinutes: forecastAccuracy?.waitMeanAbsoluteErrorMinutes ?? null,
        noShowProbabilityAvailable: false,
        noShowRiskNote: forecastAccuracy?.message ?? "No-show outcome data is unavailable for this period.",
      }),
      ...staffingRecommendations.map((item) => reportRow("staffing-recommendation", {
        hour: `${item.hour}:00`,
        forecastCustomers: Number(item.forecastCustomers.toFixed(1)),
        recommendedStaff: item.recommendedStaff,
        staffingGap: item.staffingGap,
      })),
      ...serviceDurationReport.map((item) => reportRow("service-duration", {
        serviceName: item.serviceName,
        sampleCount: item.sampleCount,
        averageEstimatedMinutes: item.averageEstimatedMinutes,
        averageActualMinutes: item.averageActualMinutes,
        averageDifferenceMinutes: item.averageDifferenceMinutes,
        meanAbsoluteErrorMinutes: item.meanAbsoluteErrorMinutes,
      })),
      ...forecast.hourly.map((hour) => reportRow("hourly-ewt-forecast", {
        hour: `${hour.hour}:00`,
        estimatedWaitMinutes: forecast.ewtMinutes,
        movingAverage: Number(hour.movingAverage.toFixed(1)),
        hybrid: Number(hour.hybrid.toFixed(1)),
        waiting: stats.waiting,
      })),
      ...(monthlyForecast?.forecast ?? []).map((month) => reportRow("monthly-demand-forecast", {
        forecastMonth: month.month,
        movingAverage: month.movingAverage,
        hybrid: month.hybrid,
      })),
    ];

    downloadCsvReport(
      `lyn-co-forecast-report-${new Date().toISOString().slice(0, 10)}.csv`,
      "Lyn & Co EWT and Operations Summary",
      rows,
    );
    setDownloadState({
      status: "success",
      message: "Forecast report prepared and sent to your browser. Check your browser downloads for transfer progress.",
      progressPercent: 100,
    });
  }

  function openCalendarFilter() {
    if (periodMenuOpen) {
      setPeriodMenuOpen(false);
      return;
    }
    setPendingFromDate(appliedFromDate);
    setPendingToDate(appliedToDate);
    setRangeAnchorDate("");
    setHoverDate("");
    const selected = new Date(`${appliedToDate}T12:00:00`);
    if (!Number.isNaN(selected.getTime())) setCalendarMonth(selected);
    setPeriodMenuOpen(true);
  }

  function selectDatePreset(preset: AnalyticsDateRangePreset) {
    setHoverDate("");
    if (preset === "custom") {
      if (pendingPreset !== "custom") {
        setPendingFromDate("");
        setPendingToDate("");
        setRangeAnchorDate("");
      }
      return;
    }
    const range = getAnalyticsPresetRange(preset, manilaToday);
    setPendingFromDate(range.from);
    setPendingToDate(range.to);
    setRangeAnchorDate("");
    setCalendarMonth(new Date(`${range.to}T12:00:00`));
  }

  function resetFromSelection() {
    setPendingFromDate("");
    setPendingToDate("");
    setRangeAnchorDate("");
    setHoverDate("");
  }

  function reselectToDate() {
    if (!pendingFromDate) {
      setPendingFromDate("");
      setPendingToDate("");
      setRangeAnchorDate("");
      return;
    }
    setPendingToDate("");
    setRangeAnchorDate(pendingFromDate);
    setHoverDate("");
  }

  function selectCalendarDate(value: string) {
    if (value < "2022-01-01" || value > manilaToday) return;
    setHoverDate("");
    if (rangeAnchorDate) {
      setPendingToDate(value);
      setRangeAnchorDate("");
      return;
    }
    if (!pendingFromDate || pendingToDate) {
      setPendingFromDate(value);
      setPendingToDate("");
      setRangeAnchorDate(value);
    }
  }

  function applyCalendarFilter() {
    if (!pendingFromDate || !pendingToDate || rangeAnchorDate) return;
    const from = pendingFromDate <= pendingToDate ? pendingFromDate : pendingToDate;
    const to = pendingFromDate <= pendingToDate ? pendingToDate : pendingFromDate;
    setAnalyticsDate(from);
    setAnalyticsRange({ from, to });
    setHoverDate("");
    setPeriodMenuOpen(false);
  }

  return (
    <AdminPageLayout fullHeight ariaBusy={isLoading}>
      <div className="analytics-workspace relative flex h-full min-h-0 flex-col gap-2 font-sans">
        <DownloadFeedback state={downloadState} />
        <header className="admin-page-heading relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 pb-1">
          <h1 className="sr-only">Forecasts &amp; Analytics</h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="inline-flex min-h-7 items-center rounded-full border border-neutral-200 bg-white px-2.5 font-medium text-neutral-700">
              <span className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${hybridSummary?.confidence === "sufficient" ? "bg-emerald-600" : "bg-neutral-400"}`} />
              {hybridSummary?.confidence === "sufficient" ? "Sufficient data" : "Limited data"}
            </span>
            <span className="inline-flex min-h-7 items-center rounded-full border border-neutral-200 bg-white px-2.5 font-medium text-neutral-700">
              Next demand: {hybridSummary ? Number(hybridSummary.forecastValue.toFixed(1)) : "—"}
            </span>
          </div>
          <div className="relative">
            <button
              type="button"
              aria-label={`Reporting range: ${analyticsDateRangePresets.find(({ id }) => id === appliedPreset)?.label ?? "Custom"} · ${formatAnalyticsRange(appliedFromDate, appliedToDate)}`}
              aria-expanded={periodMenuOpen}
              aria-controls="analytics-date-range-panel"
              onClick={openCalendarFilter}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-900 shadow-sm transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            >
              <CalendarDays size={14} aria-hidden="true" />
              <span>
                {appliedPreset === "custom" ? "Custom" : analyticsDateRangePresets.find(({ id }) => id === appliedPreset)?.label}
                {" · "}
                {formatAnalyticsRange(appliedFromDate, appliedToDate)}
              </span>
              <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${periodMenuOpen ? "rotate-180" : ""}`} />
            </button>
            {periodMenuOpen && (
              <div
                id="analytics-date-range-panel"
                role="dialog"
                aria-label="Choose reporting date range"
                onKeyDown={(event) => {
                  if (event.key === "Escape") setPeriodMenuOpen(false);
                }}
                className="absolute right-0 top-[calc(100%+6px)] z-40 w-[500px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl"
              >
                <div className="grid grid-cols-[112px_minmax(0,1fr)]">
                  <aside className="flex flex-col border-r border-neutral-200 p-2">
                    <p className="mb-1 px-2 text-[9px] font-semibold uppercase tracking-wide text-neutral-500">
                      Quick ranges
                    </p>
                    <div className="flex flex-col gap-0.5">
                      {analyticsDateRangePresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={pendingPreset === preset.id}
                          onClick={() => selectDatePreset(preset.id)}
                          className={`!min-h-0 min-w-0 rounded-md px-2 py-2 text-left text-[10px] font-medium leading-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
                            pendingPreset === preset.id
                              ? "bg-neutral-950 text-white"
                              : "text-neutral-700 hover:bg-neutral-100"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </aside>
                  <div className="min-w-0 p-3">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={resetFromSelection}
                        aria-label="Reset range and select From date"
                        className={`!min-h-0 min-w-0 rounded-lg border px-2 py-2 text-left transition ${
                          activeDateField === "from"
                            ? "border-blue-500 ring-2 ring-blue-100"
                            : "border-neutral-200"
                        }`}
                      >
                        <span className="block text-[9px] font-semibold uppercase tracking-wide text-neutral-500">
                          From{activeDateField === "from" ? " · select now" : ""}
                        </span>
                        <span className="mt-1 block truncate text-[11px] font-medium text-neutral-900">
                          {pendingFromDate ? formatAnalyticsDate(pendingFromDate) : "Select date"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={reselectToDate}
                        aria-label="Choose To date"
                        className={`!min-h-0 min-w-0 rounded-lg border px-2 py-2 text-left transition ${
                          activeDateField === "to"
                            ? "border-blue-500 ring-2 ring-blue-100"
                            : "border-neutral-200"
                        }`}
                      >
                        <span className="block text-[9px] font-semibold uppercase tracking-wide text-neutral-500">
                          To{activeDateField === "to" ? " · select now" : ""}
                        </span>
                        <span className="mt-1 block truncate text-[11px] font-medium text-neutral-900">
                          {pendingToDate ? formatAnalyticsDate(pendingToDate) : "Select date"}
                        </span>
                      </button>
                    </div>
                    <p role="status" aria-live="polite" className="my-2 min-h-4 text-[10px] font-medium text-blue-700">
                      {rangeAnchorDate
                        ? "Step 2 of 2: now pick the To date"
                        : pendingFromDate && pendingToDate
                          ? "Range set. Click any date to start a new range."
                          : "Step 1 of 2: pick the From date"}
                    </p>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-label="Previous month"
                        disabled={calendarMonth.getFullYear() === 2022 && calendarMonth.getMonth() === 0}
                        onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                        className="!min-h-0 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-200 text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronLeft size={15} aria-hidden="true" />
                      </button>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <label className="sr-only" htmlFor="analytics-calendar-month">Month</label>
                        <select
                          id="analytics-calendar-month"
                          aria-label="Calendar month"
                          value={calendarMonth.getMonth()}
                          onChange={(event) => setCalendarMonth((month) =>
                            new Date(month.getFullYear(), Number(event.target.value), 1)
                          )}
                          className="!min-h-0 h-8 min-w-0 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-900 focus-visible:outline-2 focus-visible:outline-blue-500"
                        >
                          {Array.from({ length: 12 }, (_, month) => (
                            <option key={month} value={month}>
                              {new Intl.DateTimeFormat("en-US", { month: "long" }).format(new Date(2022, month, 1))}
                            </option>
                          ))}
                        </select>
                        <label className="sr-only" htmlFor="analytics-calendar-year">Year</label>
                        <select
                          id="analytics-calendar-year"
                          aria-label="Calendar year"
                          value={calendarMonth.getFullYear()}
                          onChange={(event) => setCalendarMonth((month) =>
                            new Date(Number(event.target.value), month.getMonth(), 1)
                          )}
                          className="!min-h-0 h-8 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-900 focus-visible:outline-2 focus-visible:outline-blue-500"
                        >
                          {[2022, 2023, 2024, 2025, 2026].map((year) => (
                            <option key={year} value={year}>{year}</option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        aria-label="Next month"
                        disabled={calendarMonth.getFullYear() === 2026 && calendarMonth.getMonth() === 11}
                        onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))}
                        className="!min-h-0 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-200 text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="grid grid-cols-7 text-center text-[9px] font-semibold uppercase text-neutral-500">
                      {["S", "M", "T", "W", "T", "F", "S"].map((day, index) => (
                        <span key={`${day}-${index}`} className="py-1">{day}</span>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-y-1">
                      {buildCalendarCells(calendarMonth).map((date) => {
                        const value = toDateInputValue(date);
                        const inRange = Boolean(rangeStartDate && rangeEndDate && value >= rangeStartDate && value <= rangeEndDate);
                        const isRangeEndpoint = value === rangeStartDate || value === rangeEndDate;
                        const isOutsideMonth = date.getMonth() !== calendarMonth.getMonth();
                        const isToday = value === manilaToday;
                        const isDisabled = value < "2022-01-01" || value > manilaToday;
                        return (
                          <button
                            key={value}
                            type="button"
                            aria-label={formatAnalyticsDate(value)}
                            aria-current={isToday ? "date" : undefined}
                            aria-pressed={pendingFromDate === value || pendingToDate === value}
                            disabled={isDisabled}
                            onClick={() => selectCalendarDate(value)}
                            onMouseEnter={() => {
                              if (rangeAnchorDate) setHoverDate(value);
                            }}
                            onMouseLeave={() => {
                              if (rangeAnchorDate) setHoverDate("");
                            }}
                            onFocus={() => {
                              if (rangeAnchorDate) setHoverDate(value);
                            }}
                            className={`!min-h-0 flex h-8 w-full items-center justify-center text-[10px] transition-colors ${
                              inRange && !isRangeEndpoint ? "bg-neutral-100" : ""
                            } ${
                              isOutsideMonth ? "text-neutral-400" : "text-neutral-900"
                            } ${
                              isDisabled ? "cursor-not-allowed text-neutral-300" : "cursor-pointer hover:bg-blue-50"
                            }`}
                          >
                            <span className={`flex h-7 w-7 items-center justify-center rounded-full ${
                              isRangeEndpoint ? "bg-neutral-950 text-white" : ""
                            } ${isToday ? "font-bold underline underline-offset-2" : ""}`}>
                              {date.getDate()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2">
                  <p className="text-[10px] text-neutral-600" aria-live="polite">
                    {pendingFromDate && pendingToDate && !rangeAnchorDate
                      ? `${formatAnalyticsRange(
                        pendingFromDate <= pendingToDate ? pendingFromDate : pendingToDate,
                        pendingFromDate <= pendingToDate ? pendingToDate : pendingFromDate,
                      )} · ${getInclusiveAnalyticsDayCount(pendingFromDate, pendingToDate)} days`
                      : "Choose a From and To date"}
                  </p>
                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPeriodMenuOpen(false)}
                      className="!min-h-0 h-8 rounded-md px-3 text-[10px] font-semibold text-neutral-700 hover:bg-neutral-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={applyCalendarFilter}
                      disabled={!pendingFromDate || !pendingToDate || Boolean(rangeAnchorDate)}
                      className="!min-h-0 h-8 rounded-md bg-neutral-950 px-3 text-[10px] font-semibold text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Apply range
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </header>

        <nav
          aria-label="Analytics and forecast sections"
          role="tablist"
          className="admin-tab-bar shrink-0"
        >
          {analyticsTabs.map((tab) => (
            <button
              key={tab.id}
              id={`analytics-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`analytics-page-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className="min-w-0 px-3 text-xs font-semibold"
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {errorMessage && (
          <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-[color-mix(in_srgb,var(--app-danger)_30%,transparent)] bg-[var(--app-danger-soft)] px-3 py-2 text-xs text-[var(--app-danger)]">
            <span>{errorMessage}</span>
            <button type="button" onClick={() => void loadAnalytics()} className="ui-button-secondary min-h-11 rounded-md px-3 text-xs font-semibold">Retry</button>
          </div>
        )}

        {forecast?.crowdAlert && (
          <p className="shrink-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-700">
            Crowd threshold reached. {forecast.waitingCount} customers are waiting.
          </p>
        )}
        {!eventCalendarAvailable && (
          <p role="status" className="shrink-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-600">
            Forecasts are running without event adjustments. Apply the forecast-events database migration to include scheduled holidays and promotions.
          </p>
        )}

        {isLoading ? (
          <DashboardSkeletonGrid count={6} label="Loading analytics and forecast metrics" className="shrink-0 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6" />
        ) : stats ? (
          <div className="analytics-stat-grid grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Waiting" value={stats.waiting} />
            <StatCard label="In service" value={stats.inService} />
            <StatCard label="Completed" value={stats.completedToday} />
            <StatCard label="Appointments" value={stats.scheduledToday} />
            <StatCard label="Active staff" value={stats.activeStaff} />
            <StatCard
              label="Predicted wait"
              value={forecast?.ewtMinutes ?? 0}
              suffix=" min"
              dark
            />
          </div>
        ) : null}

        <div id={`analytics-page-${activeTab}`} role="tabpanel" aria-labelledby={`analytics-tab-${activeTab}`} aria-label={activeTabLabel} className="admin-scroll-content min-h-0 flex-1 overflow-y-auto pr-1">
          {isLoading && (
            <DashboardSkeletonGrid count={2} variant="panel" label="Loading forecast charts" className="xl:grid-cols-2" />
          )}

        {activeTab === "overview" && <section>
          {forecast && stats && (
            <section className="mb-4 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 shadow-sm" aria-labelledby="ewt-summary-heading">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 id="ewt-summary-heading" className="font-sans text-sm font-semibold text-[var(--color-ink)]">Estimated wait and operations summary</h3>
                  <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
                    {reportRange
                      ? `${reportRange.period.charAt(0).toUpperCase()}${reportRange.period.slice(1)} report · ${formatAnalyticsRange(reportRange.from, reportRange.to)}`
                      : "Current forecast and operational context"}
                  </p>
                </div>
                <span className="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-1 text-[10px] font-semibold text-[var(--app-ink-muted)]">
                  {forecast.method} · {forecast.source}
                </span>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                <AnalyticsMetric
                  label="Estimated wait"
                  value={`${forecast.ewtMinutes} min`}
                  detail={`${stats.waiting} waiting · ${forecast.remainingMinutes} min remaining in current service`}
                />
                <AnalyticsMetric
                  label="Observed no-show rate"
                  value={forecastAccuracy?.observedOutcomes.noShowRate === null
                    || forecastAccuracy?.observedOutcomes.noShowRate === undefined
                    ? "No data"
                    : `${forecastAccuracy.observedOutcomes.noShowRate}%`}
                  detail={forecastAccuracy
                    ? `${forecastAccuracy.observedOutcomes.noShowCount} no-shows / ${forecastAccuracy.observedOutcomes.completedCount + forecastAccuracy.observedOutcomes.noShowCount} recorded outcomes. ${forecastAccuracy.message}`
                    : "Historical no-show outcomes are unavailable."}
                />
                <AnalyticsMetric
                  label="Wait prediction accuracy"
                  value={forecastAccuracy?.waitMeanAbsoluteErrorMinutes === null
                    || forecastAccuracy?.waitMeanAbsoluteErrorMinutes === undefined
                    ? "No data"
                    : `${forecastAccuracy.waitMeanAbsoluteErrorMinutes} min MAE`}
                  detail={forecastAccuracy?.message ?? "Historical prediction accuracy is unavailable."}
                />
                <AnalyticsMetric
                  label="Staffing recommendations"
                  value={`${staffingShortageHours} understaffed hours`}
                  detail={`${staffingRecommendations.length} hourly recommendations · ${stats.activeStaff} active staff`}
                />
                <AnalyticsMetric
                  label="Average estimated service"
                  value={`${averageServiceMinutes} min`}
                  detail={`${serviceDurationReport.reduce((total, item) => total + item.sampleCount, 0)} completed service samples`}
                />
              </div>
              {serviceDurationReport.length > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <h4 className="mb-2 text-xs font-semibold text-[var(--color-ink)]">Service duration report</h4>
                  <table className="admin-responsive-table w-full table-fixed text-left text-xs">
                    <thead className="text-[var(--app-ink-muted)]">
                      <tr><th className="py-2">Service</th><th>Samples</th><th>Estimated avg.</th><th>Actual avg.</th><th>Mean absolute error</th></tr>
                    </thead>
                    <tbody>
                      {serviceDurationReport.map((item) => (
                        <tr key={item.serviceId} className="border-t border-neutral-200 text-[var(--color-ink)]">
                          <td data-label="Service" className="py-2">{item.serviceName}</td>
                          <td data-label="Samples">{item.sampleCount}</td>
                          <td data-label="Estimated average">{item.averageEstimatedMinutes} min</td>
                          <td data-label="Actual average">{item.averageActualMinutes} min</td>
                          <td data-label="Mean absolute error">{item.meanAbsoluteErrorMinutes} min</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </section>}

        {(activeTab === "demand" || activeTab === "staffing") && importedDemandScenario && (
          <section aria-labelledby="imported-demand-title" className="mb-5 rounded-xl border border-mist bg-white p-4">
            <h2 id="imported-demand-title" className="font-display text-lg font-semibold">Imported history scenario</h2>
            <p className="mt-1 text-sm text-ink/70">
              {importedDemandScenario.importedRecords.toLocaleString()} CSV service records · {importedDemandScenario.averageServiceMinutes} min average service · Scenario date {importedDemandScenario.date}
            </p>
            <p className="mt-1 text-sm text-ink/70">
              Each imported service record counts as one arrival for this scenario. {importedDemandScenario.model.active ? "Regression forecast" : "Moving-average forecast"}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-mist">
                  <th scope="col" className="p-2">Hour</th>
                  <th scope="col" className="p-2">Forecast arrivals</th>
                  <th scope="col" className="p-2">Staff needed</th>
                </tr></thead>
                <tbody>{importedDemandScenario.hourly.map((row) => (
                  <tr key={row.hour} className="border-b border-mist">
                    <th scope="row" className="p-2 font-medium">{String(row.hour).padStart(2, "0")}:00</th>
                    <td className="p-2">{row.forecastCustomers}</td>
                    <td className="p-2">{row.recommendedStaff}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}
        {activeTab === "demand" && monthlyForecast && (
          <section className="min-h-full rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-ink)]">Peak-month forecast</h2>
                <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Monthly queue arrivals forecast from historical arrivals; the trained demand model is used when it beats its holdout baseline.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--app-ink-muted)]">12-month history</span>
                <button type="button" onClick={() => setActiveTab("events")} className="dashboard-primary-action min-h-8 rounded-lg px-3 text-[10px] font-semibold">
                  Plan seasonal demand
                </button>
              </div>
            </div>
            <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3" aria-label="Demand model training summary">
              <p className="text-sm font-semibold text-[var(--color-ink)]">
                {forecast?.demandModel.active ? "Historical-arrival demand model active" : "Moving-average fallback active"}
              </p>
              <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
                Separate from the wait-time MLR; trained from queue arrivals in the last 90 days.
                {forecast?.demandModel.trainingDays
                  ? ` ${forecast.demandModel.trainingDays} days with arrivals · ${forecast.demandModel.nTrain} train / ${forecast.demandModel.nTest} holdout hourly samples.`
                  : " Not enough historical arrival days to train the model yet."}
              </p>
              {forecast?.demandModel.maeTest !== null && forecast?.demandModel.maeTest !== undefined && (
                <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
                  Holdout MAE {forecast.demandModel.maeTest} arrivals/hour · baseline {forecast.demandModel.baselineMae} · R² {forecast.demandModel.r2Test}.
                </p>
              )}
            </div>
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold text-[var(--app-ink-muted)]">Monthly arrivals</h3>
                <div className="mt-3 flex h-32 items-end gap-1 overflow-hidden border-b border-neutral-200 pb-1" role="img" aria-label="Monthly historical queue arrivals">
                  {monthlyForecast.history.map((month) => {
                    const maxCount = Math.max(1, ...monthlyForecast.history.map((item) => item.count));
                    const height = Math.max(3, (month.count / maxCount) * 100);
                    return <div key={month.month} title={`${month.month}: ${month.count} visits`} className="flex h-full min-w-5 flex-1 items-end"><div className="w-full rounded-t bg-[var(--app-accent)]/75" style={{ height: `${height}%` }} /></div>;
                  })}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-[var(--app-ink-muted)]">
                  <span>{monthlyForecast.history[0]?.month}</span><span>{monthlyForecast.history.at(-1)?.month}</span>
                </div>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-[var(--app-ink-muted)]">Next 3 months</h3>
                <div className="mt-3">
                  <table className="admin-responsive-table w-full table-fixed text-left text-xs">
                    <thead className="text-[var(--app-ink-muted)]"><tr><th className="py-2">Month</th><th className="py-2">Moving avg.</th><th className="py-2">Forecast</th></tr></thead>
                    <tbody>{paginatedMonthlyForecast.items.map((month) => (
                      <tr key={month.month} className="border-t border-neutral-200 text-[var(--color-ink)]">
                        <td data-label="Month" className="py-2">{month.month}</td><td data-label="Moving average">{month.movingAverage}</td><td data-label="Forecast" className="font-semibold">{month.hybrid}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                  <PaginationControls
                    page={paginatedMonthlyForecast.page}
                    totalPages={paginatedMonthlyForecast.totalPages}
                    firstItem={paginatedMonthlyForecast.firstItem}
                    lastItem={paginatedMonthlyForecast.lastItem}
                    totalItems={monthlyForecast.forecast.length}
                    onPageChange={setMonthlyForecastPage}
                    label="Monthly forecast"
                  />
                </div>
              </div>
            </div>
          </section>
        )}

        {activeTab === "demand" && (
          <div className="mt-3 grid gap-3 xl:grid-cols-[1.45fr_1fr]">
            <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-[var(--color-ink)]">Peak-hour forecast</h2>
                <span className="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--app-ink-muted)]">
                  Demand
                </span>
              </div>
              {forecast && (
                <div className="mt-3 overflow-hidden pb-1" role="img" aria-label="Hourly arrival volume forecast">
                  <div className="flex h-36 items-end gap-1">
                    {forecast.hourly.map((hour) => (
                      <div key={hour.hour} className="flex flex-1 flex-col items-center gap-2">
                        <div
                          className="w-full rounded-t-xl bg-gradient-to-t from-[var(--app-accent)] to-[var(--color-sage)] shadow-[0_8px_18px_rgba(0,0,0,0.12)]"
                          style={{ height: `${Math.max(12, (hour.hybrid / maxHybrid) * 100)}%` }}
                          title={`Moving average ${hour.movingAverage} · final ${hour.hybrid}`}
                        />
                        <span className="text-[8px] text-[var(--app-ink-muted)]">{hour.hour}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-[var(--color-ink)]">Staffing vs demand</h2>
                <span className="rounded-full bg-[var(--app-accent-soft)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--app-ink-muted)]">
                  Forecast
                </span>
              </div>
              {demandTrend.length > 0 && (
                <div className="mt-3 h-40 w-full">
                  <svg viewBox="0 0 320 180" className="h-full w-full" role="img" aria-label="Demand and staffing trend">
                    <defs>
                      <linearGradient id="demandLine" x1="0" x2="1">
                        <stop offset="0%" stopColor="var(--app-accent)" />
                        <stop offset="100%" stopColor="var(--color-sage)" />
                      </linearGradient>
                      <linearGradient id="staffLine" x1="0" x2="1">
                        <stop offset="0%" stopColor="var(--color-sage)" />
                        <stop offset="100%" stopColor="var(--app-accent-soft)" />
                      </linearGradient>
                    </defs>
                    {[0, 1, 2, 3].map((tick) => (
                      <line key={tick} x1="24" x2="296" y1={24 + tick * 36} y2={24 + tick * 36} stroke="#e5e5e5" strokeDasharray="4 6" />
                    ))}
                    {demandTrend.map((point, index) => {
                      const x = 24 + (index * 268) / Math.max(1, demandTrend.length - 1);
                      const demandY = 150 - (point.demand / maxDemand) * 110;
                      const staffY = 150 - (point.staff / maxStaff) * 110;
                      return (
                        <g key={point.label}>
                          <circle cx={x} cy={demandY} r="3.5" fill="var(--app-accent)" />
                          <circle cx={x} cy={staffY} r="3" fill="var(--color-sage)" />
                          {index < demandTrend.length - 1 && (
                            <>
                              <line x1={x} x2={24 + ((index + 1) * 268) / Math.max(1, demandTrend.length - 1)} y1={demandY} y2={150 - (demandTrend[index + 1].demand / maxDemand) * 110} stroke="url(#demandLine)" strokeWidth="2.5" fill="none" />
                              <line x1={x} x2={24 + ((index + 1) * 268) / Math.max(1, demandTrend.length - 1)} y1={staffY} y2={150 - (demandTrend[index + 1].staff / maxStaff) * 110} stroke="url(#staffLine)" strokeWidth="2" fill="none" />
                            </>
                          )}
                        </g>
                      );
                    })}
                    {demandTrend.map((point, index) => {
                      const x = 24 + (index * 268) / Math.max(1, demandTrend.length - 1);
                      return <text key={`${point.label}-label`} x={x} y="170" textAnchor="middle" fontSize="8" fill="var(--app-ink-muted)">{index % 2 === 0 ? point.label.split(":")[0] : ""}</text>;
                    })}
                  </svg>
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === "staffing" && <section className="min-h-full rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--color-ink)]">Staffing recommendations</h2>
              <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Based on hourly demand and an average service duration of {averageServiceMinutes} minutes.</p>
              <div className="mt-4 overflow-x-hidden">
                <table className="admin-responsive-table w-full table-fixed text-left text-xs">
                  <thead className="bg-[var(--app-surface)] text-[var(--app-ink-muted)]">
                    <tr><th className="py-2">Hour</th><th>Forecast</th><th>Staff needed</th><th>Gap</th></tr>
                  </thead>
                  <tbody>
                    {paginatedStaffing.items.map((item) => (
                      <tr key={item.hour} className="border-t border-neutral-200">
                        <td data-label="Hour" className="py-2">{item.hour}:00</td>
                        <td data-label="Forecast">{item.forecastCustomers}</td>
                        <td data-label="Staff needed">{item.recommendedStaff}</td>
                        <td data-label="Gap" className={item.staffingGap > 0 ? "font-semibold" : "text-[var(--app-ink-muted)]"}>
                          {item.staffingGap > 0 ? `+${item.staffingGap} short` : "Covered"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationControls
                  page={paginatedStaffing.page}
                  totalPages={paginatedStaffing.totalPages}
                  firstItem={paginatedStaffing.firstItem}
                  lastItem={paginatedStaffing.lastItem}
                  totalItems={staffingRecommendations.length}
                  onPageChange={setStaffingPage}
                  label="Staffing recommendations"
                />
              </div>
            </div>
        </section>}

        {activeTab === "accuracy" && <section className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--color-ink)]">Wait and no-show forecast accuracy</h2>
            <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Historical forecast accuracy is reported only when predictions can be matched to observed visits.</p>
            {forecastAccuracy && (
              <>
                <p role="status" className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-[var(--app-ink-muted)]">
                  {forecastAccuracy.available
                    ? `Wait MAE uses ${forecastAccuracy.sampleCount} completed visits; predictions are linked to ${forecastAccuracy.linkedOutcomeCount} completed/no-show outcomes.`
                    : forecastAccuracy.message}
                </p>
                {forecastAccuracy.available && (
                  <p className="mt-2 text-xs text-[var(--app-ink-muted)]">{forecastAccuracy.message}</p>
                )}
                <div className="mt-4 grid gap-3">
                  <AnalyticsMetric
                    label="Observed no-show rate"
                    value={forecastAccuracy.observedOutcomes.noShowRate === null
                      ? "No data"
                      : `${forecastAccuracy.observedOutcomes.noShowRate}%`}
                    detail={`${forecastAccuracy.observedOutcomes.noShowCount} no-shows / ${forecastAccuracy.observedOutcomes.completedCount + forecastAccuracy.observedOutcomes.noShowCount} completed or no-show visits`}
                  />
                </div>
                {forecastAccuracy.available && (
                  <p className="mt-3 text-xs text-[var(--app-ink-muted)]">
                    Wait MAE: {forecastAccuracy.waitMeanAbsoluteErrorMinutes ?? "—"} min · RMSE: {forecastAccuracy.waitRootMeanSquaredErrorMinutes ?? "—"} min · Average predicted/actual wait: {forecastAccuracy.averagePredictedWaitMinutes ?? "—"} / {forecastAccuracy.observedOutcomes.averageActualWaitMinutes ?? "—"} min
                  </p>
                )}
                {!!forecastAccuracy.workloadComparison?.sampleCount && (
                  <p className="mt-2 text-xs text-[var(--app-ink-muted)]">
                    Same-ticket comparison ({forecastAccuracy.workloadComparison.sampleCount} hybrid visits): hybrid MAE {forecastAccuracy.workloadComparison.hybrid.mae} min and RMSE {forecastAccuracy.workloadComparison.hybrid.rmse} min · workload-only MAE {forecastAccuracy.workloadComparison.workload.mae} min and RMSE {forecastAccuracy.workloadComparison.workload.rmse} min.
                  </p>
                )}
                {!!forecastAccuracy.waitSamples?.length && (
                  <button
                    type="button"
                    className="ui-button-secondary mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold"
                    onClick={() => downloadCsvReport("lynq-matched-waits.csv", "", forecastAccuracy.waitSamples!.map((sample) => ({
                      ticket_number: sample.ticketNumber,
                      joined_at: sample.joinedAt,
                      predicted_minutes: sample.predictedMinutes,
                      actual_minutes: sample.actualMinutes,
                      absolute_error_minutes: Math.abs(sample.predictedMinutes - sample.actualMinutes),
                      squared_error_minutes: (sample.predictedMinutes - sample.actualMinutes) ** 2,
                      workload_estimate_minutes: sample.workloadMinutes,
                      model_id: sample.modelId,
                    })))}
                  >
                    <Download size={16} aria-hidden="true" /> Download matched waits
                  </button>
                )}
                {forecastAccuracy.available && (
                  <button
                    type="button"
                    className="ui-button-secondary ml-2 mt-3 min-h-10 rounded-lg px-3 text-sm font-semibold"
                    onClick={() => void recordWaitEvaluation()}
                    disabled={isLoading || isRecordingEvaluation}
                  >
                    {isRecordingEvaluation ? "Recording…" : "Record evaluation in Audit Logs"}
                  </button>
                )}
                {evaluationStatus && <p role="status" className="mt-2 text-sm">{evaluationStatus}</p>}
              </>
            )}
          </div>
        </section>}

        {activeTab === "training" && <ForecastDatasetImportPanel />}
        {activeTab === "events" && <ForecastEventsPanel />}
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={!forecast || !stats}
          className="absolute bottom-2 right-1 z-10 inline-flex !min-h-0 h-8 items-center gap-1.5 rounded-full bg-neutral-950 px-4 text-[10px] font-semibold text-white shadow-lg transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download size={13} aria-hidden="true" />
          Export CSV
        </button>
      </div>
    </AdminPageLayout>
  );
}

function AnalyticsMetric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-h-20 rounded-lg border border-neutral-200 bg-white p-3">
      <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-[var(--app-ink-muted)]">{label}</p>
      <p className="mt-1 text-base font-semibold text-[var(--color-ink)]">{value}</p>
      {detail && <p className="mt-1 text-[10px] leading-4 text-[var(--app-ink-muted)]">{detail}</p>}
    </div>
  );
}

function StatCard({
  label,
  value,
  suffix = "",
  dark = false,
}: {
  label: string;
  value: number;
  suffix?: string;
  dark?: boolean;
}) {
  return (
    <article className={`min-h-[54px] rounded-lg border px-3 py-2 ${
      dark ? "border-neutral-950 bg-neutral-950 text-white" : "border-neutral-200 bg-white text-neutral-950"
    }`}>
      <p className={`text-[9px] font-medium uppercase tracking-[0.11em] ${dark ? "text-white/70" : "text-neutral-500"}`}>
        {label}
      </p>
      <p className="mt-1 flex items-baseline gap-1 text-lg font-semibold leading-none tabular-nums" aria-live="polite">
        {value}
        {suffix && <span className={`text-[10px] font-medium ${dark ? "text-white/75" : "text-neutral-500"}`}>{suffix}</span>}
      </p>
    </article>
  );
}
