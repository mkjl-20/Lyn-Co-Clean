import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, ChartNoAxesCombined, CircleCheck, Clock3, FileText, Scissors, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import {
  fetchAnalyticsForecast,
  type AnalyticsSnapshot,
  type ForecastAccuracy,
  type HybridForecast,
} from "../../analytics/services/forecastService";
import { subscribeToQueueChanges } from "../../queue/services/queueAdminService";
import "@/shared/components/operationsDashboard.css";

function getManilaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function AdminDashboardPage() {
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null);
  const [forecast, setForecast] = useState<HybridForecast | null>(null);
  const [forecastAccuracy, setForecastAccuracy] = useState<ForecastAccuracy | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    let loading = false;
    let refreshQueued = false;

    async function refresh() {
      if (loading) {
        refreshQueued = true;
        return;
      }
      loading = true;
      try {
        const data = await fetchAnalyticsForecast("day", getManilaToday());
        if (!active) return;
        setSnapshot(data.snapshot);
        setForecast(data.forecast);
        setForecastAccuracy(data.forecastAccuracy);
        setErrorMessage(null);
      } catch (error) {
        if (active) setErrorMessage(error instanceof Error ? error.message : "Unable to load dashboard.");
      } finally {
        loading = false;
        if (active) setIsLoading(false);
        if (active && refreshQueued) {
          refreshQueued = false;
          void refresh();
        }
      }
    }

    void refresh();
    const unsubscribe = subscribeToQueueChanges(() => void refresh());
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [retryCount]);

  const observedNoShowRate = forecastAccuracy?.observedOutcomes.noShowRate ?? null;
  const noShowRiskElevated = observedNoShowRate !== null && observedNoShowRate > 20;
  const peakDemand = forecast?.hourly.reduce(
    (peak, hour) => hour.hybrid > peak.hybrid ? hour : peak,
    forecast.hourly[0] ?? { hour: 0, hybrid: 0, movingAverage: 0 },
  );
  const queueStats = [
    { label: "Waiting", value: snapshot?.waiting, Icon: Clock3 },
    { label: "In service", value: snapshot?.inService, Icon: Scissors },
    { label: "Completed today", value: snapshot?.completedToday, Icon: CircleCheck },
    { label: "Active staff", value: snapshot?.activeStaff, Icon: UsersRound },
  ];
  const forecastStats: {
    label: string;
    value: number | string | undefined;
    suffix?: string;
    detail?: string;
    badge?: string | null;
    isRisk?: boolean;
    badgeTone?: "risk" | "success" | "neutral";
  }[] = [
    {
      label: "Estimated wait",
      value: forecast?.ewtMinutes,
      suffix: " min",
      detail: forecast
        ? `${forecast.remainingMinutes} min of queue workload`
        : undefined,
    },
    {
      label: "Peak demand",
      value: peakDemand ? Math.round(peakDemand.hybrid * 10) / 10 : undefined,
      suffix: " / hr",
      detail: peakDemand ? `Forecast peak at ${String(peakDemand.hour).padStart(2, "0")}:00` : undefined,
    },
    {
      label: "Observed no-show rate",
      value: observedNoShowRate === null ? "—" : `${observedNoShowRate}%`,
      detail: observedNoShowRate === null
        ? "No linked outcomes for this period"
        : "Based on recorded visits",
      badge: observedNoShowRate === null ? "Insufficient data" : noShowRiskElevated ? "Elevated" : "At/below 20%",
      isRisk: noShowRiskElevated,
      badgeTone: observedNoShowRate === null ? "neutral" : noShowRiskElevated ? "risk" : "success",
    },
  ];

  return (
    <main className="operations-dashboard" aria-busy={isLoading}>
      <div className="operations-dashboard__content">
        <header className="operations-dashboard__header">
          <div>
            <h1>Admin Dashboard</h1>
            <p className="operations-dashboard__date">
              <CalendarDays size={16} aria-hidden="true" />
              {new Intl.DateTimeFormat(undefined, { timeZone: "Asia/Manila", weekday: "long", month: "long", day: "numeric" }).format(new Date())}
            </p>
          </div>
          <Link to="/lyn-co/admin/queue" className="operations-dashboard__primary">
            Manage queue <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </header>

        {errorMessage && (
          <div role="alert" className="admin-dashboard-error flex flex-wrap items-center justify-between gap-1 rounded-2xl border border-[color-mix(in_srgb,var(--app-danger)_30%,transparent)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-[var(--app-danger)]">
            <span>{errorMessage}</span>
            <button type="button" onClick={() => { setErrorMessage(null); setIsLoading(snapshot === null); setRetryCount((count) => count + 1); }} className="ui-button-secondary min-h-11 rounded-lg px-3 font-semibold">Retry</button>
          </div>
        )}

        <section aria-labelledby="admin-queue-summary">
          <h2 id="admin-queue-summary" className="operations-dashboard__section-title">Queue overview</h2>
          <div className="operations-dashboard__metrics">
            {queueStats.map(({ label, value, Icon }) => (
              <article key={label} className="operations-dashboard__metric">
                <span className="operations-dashboard__icon"><Icon size={19} aria-hidden="true" /></span>
                <p>{label}</p>
                <strong>{isLoading ? <span className="operations-dashboard__placeholder operations-dashboard__value-placeholder" aria-hidden="true" /> : value ?? "—"}</strong>
              </article>
            ))}
          </div>
        </section>

        <div className="operations-dashboard__columns">
          <section className="operations-dashboard__panel" aria-labelledby="admin-forecast">
            <h2 id="admin-forecast" className="operations-dashboard__panel-title">Forecast and outcomes</h2>
            <div className="operations-dashboard__forecast">
              {forecastStats.map(({ label, value, suffix, detail, badge, isRisk, badgeTone }) => (
                <article key={label} className="operations-dashboard__forecast-item">
                  <p>{label}</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums" aria-live="polite">
                    {isLoading ? <span className="operations-dashboard__placeholder operations-dashboard__value-placeholder" aria-hidden="true" /> : typeof value === "number" ? `${value}${suffix ?? ""}` : value ?? "—"}
                  </p>
                  {isLoading && <p className="mt-2 text-xs leading-5"><span className="operations-dashboard__placeholder [--placeholder-width:80%]" aria-hidden="true" /></p>}
                  {badge && !isLoading && (
                    <span className={`mt-2 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      badgeTone === "risk" || isRisk
                        ? "border-[color-mix(in_srgb,var(--app-danger)_35%,transparent)] bg-[var(--app-danger-soft)] text-[var(--app-danger)]"
                        : badgeTone === "neutral"
                          ? "border-[var(--app-border)] bg-[var(--app-surface-soft)] text-[var(--app-ink-muted)]"
                          : "border-[color-mix(in_srgb,var(--app-success)_35%,transparent)] bg-[var(--app-success-soft)] text-[var(--app-success)]"
                    }`}>
                      {badge}
                    </span>
                  )}
                  {detail && !isLoading && <p className="mt-2 text-xs leading-5 text-[var(--app-ink-muted)]">{detail}</p>}
                </article>
              ))}
            </div>
          </section>

          <nav aria-labelledby="admin-tasks" className="operations-dashboard__panel">
            <h2 id="admin-tasks" className="operations-dashboard__panel-title">Manage operations</h2>
            <DashboardLink
              to="/lyn-co/admin/staff"
              title="Staff management"
              icon={<UsersRound size={18} aria-hidden="true" />}
              detail="Manage staff and service roles"
            />
            <DashboardLink
              to="/lyn-co/admin/analytics"
              title="Forecast & EWT"
              icon={<ChartNoAxesCombined size={18} aria-hidden="true" />}
              detail="Explore demand and wait estimates"
            />
            <DashboardLink
              to="/lyn-co/admin/module/reports"
              title="Reports"
              icon={<FileText size={18} aria-hidden="true" />}
              detail="Review visits, services, and revenue"
            />
          </nav>
        </div>
      </div>
    </main>
  );
}

function DashboardLink({
  to,
  title,
  icon,
  detail,
}: {
  to: string;
  title: string;
  icon: ReactNode;
  detail: string;
}) {
  return (
    <Link to={to} className="operations-dashboard__task">
      <span className="operations-dashboard__icon">{icon}</span>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  );
}
