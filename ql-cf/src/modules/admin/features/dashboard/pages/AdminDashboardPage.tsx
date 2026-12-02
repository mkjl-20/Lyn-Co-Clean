import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChartNoAxesCombined, ListOrdered, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import {
  fetchAnalyticsForecast,
  type AnalyticsSnapshot,
  type ForecastAccuracy,
  type HybridForecast,
} from "../../analytics/services/forecastService";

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

  async function loadDashboard() {
    try {
      const data = await fetchAnalyticsForecast("day", getManilaToday());
      setSnapshot(data.snapshot);
      setForecast(data.forecast);
      setForecastAccuracy(data.forecastAccuracy);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to load dashboard.");
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void fetchAnalyticsForecast("day", getManilaToday())
      .then((data) => {
        if (active) {
          setSnapshot(data.snapshot);
          setForecast(data.forecast);
          setForecastAccuracy(data.forecastAccuracy);
        }
      })
      .catch((error: unknown) => {
        if (active) setErrorMessage(error instanceof Error ? error.message : "Unable to load dashboard.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const observedNoShowRate = forecastAccuracy?.observedOutcomes.noShowRate ?? null;
  const noShowRiskElevated = observedNoShowRate !== null && observedNoShowRate > 20;
  const peakDemand = forecast?.hourly.reduce(
    (peak, hour) => hour.hybrid > peak.hybrid ? hour : peak,
    forecast.hourly[0] ?? { hour: 0, hybrid: 0, movingAverage: 0 },
  );
  const stats: {
    label: string;
    value: number | string | undefined;
    suffix?: string;
    detail?: string;
    badge?: string | null;
    isRisk?: boolean;
    badgeTone?: "risk" | "success" | "neutral";
  }[] = [
    { label: "Waiting", value: snapshot?.waiting },
    { label: "In service", value: snapshot?.inService },
    { label: "Completed today", value: snapshot?.completedToday },
    { label: "Active staff", value: snapshot?.activeStaff },
    {
      label: "Estimated wait",
      value: forecast?.ewtMinutes,
      suffix: " min",
      detail: forecast
        ? `${forecast.waitingCount} waiting · ${forecast.remainingMinutes} min queue workload · ${forecast.method} (${forecast.source})`
        : undefined,
    },
    {
      label: "Peak demand",
      value: peakDemand ? Math.round(peakDemand.hybrid * 10) / 10 : undefined,
      suffix: " / hr",
      detail: peakDemand ? `Forecast peak at ${String(peakDemand.hour).padStart(2, "0")}:00` : undefined,
    },
    {
      label: "No-show risk",
      value: observedNoShowRate === null ? "—" : `${observedNoShowRate}%`,
      detail: observedNoShowRate === null
        ? "No linked outcomes for this period; individual prediction unavailable"
        : "Based on historical outcomes; individual prediction unavailable",
      badge: observedNoShowRate === null ? "Insufficient data" : noShowRiskElevated ? "Elevated" : "At/below 20%",
      isRisk: noShowRiskElevated,
      badgeTone: observedNoShowRate === null ? "neutral" : noShowRiskElevated ? "risk" : "success",
    },
  ];

  return (
    <main className="admin-dashboard-page min-h-full text-[var(--dashboard-text)]" aria-busy={isLoading}>
      <div className="flex min-h-full w-full flex-col justify-start gap-2 px-3 pb-10 pt-10 sm:gap-3 sm:px-4 sm:pb-10 sm:pt-12 lg:px-5 lg:pt-12">
        <header className="admin-page-heading mb-2 flex flex-wrap items-end justify-between gap-1">
          <div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Admin Dashboard</h1>
          </div>
          <p className="text-xs text-[var(--dashboard-muted)]">
            {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date())}
          </p>
        </header>

        {errorMessage && (
          <div role="alert" className="admin-dashboard-error flex flex-wrap items-center justify-between gap-1 rounded-2xl border border-[color-mix(in_srgb,var(--app-danger)_30%,transparent)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-[var(--app-danger)]">
            <span>{errorMessage}</span>
            <button type="button" onClick={() => { setErrorMessage(null); setIsLoading(true); void loadDashboard(); }} className="ui-button-secondary min-h-11 rounded-lg px-3 font-semibold">Retry</button>
          </div>
        )}

        <section className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-7" aria-label="Today's queue summary">
          {stats.map(({ label, value, suffix, detail, badge, isRisk, badgeTone }) => (
            <article key={label} className="admin-dashboard-tile min-h-24 p-3 sm:min-h-28 sm:p-4">
              <p className="text-xs text-[var(--dashboard-muted)]">{label}</p>
              <p className={`mt-2 font-semibold tracking-tight tabular-nums ${typeof value === "string" ? "text-xl sm:text-2xl" : "text-3xl"}`} aria-live="polite">
                {isLoading ? <span className="dashboard-skeleton-line h-8 w-16 bg-[var(--dashboard-raised)]" /> : typeof value === "number" ? `${value}${suffix ?? ""}` : value ?? "—"}
              </p>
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
              {detail && !isLoading && <p className="mt-2 text-[10px] leading-4 text-[var(--dashboard-muted)]">{detail}</p>}
              <div className="mt-2 h-px bg-[var(--dashboard-border)]" />
            </article>
          ))}
        </section>

        <nav aria-label="Admin tasks" className="grid shrink-0 auto-rows-fr grid-cols-2 gap-1 xl:grid-cols-4">
          <DashboardLink
            to="/lyn-co/admin/queue"
            title="Queue"
            icon={<ListOrdered size={18} aria-hidden="true" />}
            primaryLabel="Waiting"
            primaryValue={snapshot?.waiting}
            secondaryLabel="In service"
            secondaryValue={snapshot?.inService}
            isLoading={isLoading}
            className="col-span-2"
          />
          <DashboardLink
            to="/lyn-co/admin/staff"
            title="Staff"
            icon={<UsersRound size={18} aria-hidden="true" />}
            primaryLabel="Active staff"
            primaryValue={snapshot?.activeStaff}
            isLoading={isLoading}
          />
          <DashboardLink
            to="/lyn-co/admin/analytics"
            title="Analytics"
            icon={<ChartNoAxesCombined size={18} aria-hidden="true" />}
            primaryLabel="Completed today"
            primaryValue={snapshot?.completedToday}
            isLoading={isLoading}
          />
        </nav>
      </div>
    </main>
  );
}

function DashboardLink({
  to,
  title,
  icon,
  primaryLabel,
  primaryValue,
  secondaryLabel,
  secondaryValue,
  isLoading,
  className = "",
}: {
  to: string;
  title: string;
  icon: ReactNode;
  primaryLabel: string;
  primaryValue: number | undefined;
  secondaryLabel?: string;
  secondaryValue?: number;
  isLoading: boolean;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={`admin-dashboard-tile group flex min-h-28 flex-col justify-between p-3 text-[var(--dashboard-text)] transition-colors hover:bg-[var(--dashboard-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dashboard-text)] sm:min-h-40 sm:p-4 ${className}`}
    >
      <div className="flex items-start justify-between gap-1">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        </div>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--dashboard-border)] text-[var(--dashboard-text)]">
          {icon}
        </span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-1 sm:mt-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--dashboard-muted)]">{primaryLabel}</p>
          <div className="mt-1 flex items-end justify-between gap-1">
            <p className="text-3xl font-semibold tracking-tight tabular-nums" aria-live="polite">
              {isLoading ? <span className="dashboard-skeleton-line mt-2 h-8 w-16 bg-[var(--dashboard-raised)]" /> : primaryValue ?? "—"}
            </p>
            {secondaryLabel && (
              <div className="text-right">
                <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--dashboard-muted)]">{secondaryLabel}</p>
                <p className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums" aria-live="polite">
                  {isLoading ? <span className="dashboard-skeleton-line mt-2 h-6 w-10 bg-[var(--dashboard-raised)]" /> : secondaryValue ?? "—"}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}
