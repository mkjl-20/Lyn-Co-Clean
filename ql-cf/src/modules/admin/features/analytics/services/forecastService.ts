import { apiRequest } from "@/shared/lib/apiClient";
import { supabaseClient } from "@/shared/lib/supabaseClient";

export interface HourlyForecast {
  hour: number;
  movingAverage: number;
  hybrid: number;
}

export interface HybridForecast {
  method: string;
  source: string;
  hourly: HourlyForecast[];
  demandModel: {
    active: boolean;
    trainingDays: number;
    nTrain: number;
    nTest: number;
    maeTest: number | null;
    baselineMae: number | null;
    r2Test: number | null;
  };
  ewtMinutes: number;
  waitingCount: number;
  remainingMinutes: number;
  activeStaff: number;
  crowdAlert: boolean;
}

export interface AnalyticsSnapshot {
  waiting: number;
  inService: number;
  completedToday: number;
  scheduledToday: number;
  activeStaff: number;
}

export interface MonthlyForecast {
  history: { month: string; count: number }[];
  forecast: { month: string; movingAverage: number; hybrid: number }[];
}

export interface StaffingRecommendation {
  hour: number;
  forecastCustomers: number;
  activeStaff: number;
  recommendedStaff: number;
  staffingGap: number;
}

export interface ServiceDurationSummary {
  serviceId: string;
  serviceName: string;
  sampleCount: number;
  averageEstimatedMinutes: number;
  averageActualMinutes: number;
  averageDifferenceMinutes: number;
  meanAbsoluteErrorMinutes: number;
}

export interface ForecastAccuracy {
  available: boolean;
  sampleCount: number;
  linkedOutcomeCount: number;
  waitMeanAbsoluteErrorMinutes: number | null;
  waitRootMeanSquaredErrorMinutes: number | null;
  workloadComparison: {
    sampleCount: number;
    hybrid: { mae: number | null; rmse: number | null };
    workload: { mae: number | null; rmse: number | null };
  };
  waitSamples?: {
    ticketNumber: number;
    joinedAt: string;
    predictedMinutes: number;
    actualMinutes: number;
    workloadMinutes: number | null;
    modelId: string | null;
  }[];
  noShowBrierScore: number | null;
  averagePredictedWaitMinutes: number | null;
  message: string;
  observedOutcomes: {
    completedCount: number;
    noShowCount: number;
    noShowRate: number | null;
    actualWaitSampleCount: number;
    averageActualWaitMinutes: number | null;
  };
}

export interface EwtRollupLog {
  created_at: string;
  payload: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function fetchEwtAnalytics(): Promise<{ dailyAccuracy: EwtRollupLog[] }> {
  const logsResult = await supabaseClient
    .from("forecast_logs")
    .select("created_at, payload")
    .contains("payload", { source: "ewt_rollup" })
    .order("created_at", { ascending: false })
    .limit(30);
  if (logsResult.error) throw new Error(logsResult.error.message);

  const dailyAccuracy = (logsResult.data ?? []).map((row): EwtRollupLog => {
    if (!isRecord(row.payload)) {
      throw new Error("A daily EWT accuracy row has an unexpected payload.");
    }
    return { created_at: row.created_at, payload: row.payload };
  });

  return { dailyAccuracy };
}

export async function fetchAnalyticsForecast(
  period: "day" | "week" | "month" | "year",
  date: string,
  range?: { from: string; to: string },
  includeWaitSamples = false,
  recordEvaluation = false,
) {
  const search = new URLSearchParams({ period, date });
  if (includeWaitSamples) search.set("includeWaitSamples", "1");
  if (range) {
    search.set("from", range.from);
    search.set("to", range.to);
  }
  return apiRequest<{
    snapshot: AnalyticsSnapshot;
    forecast: HybridForecast;
    staffingRecommendations: StaffingRecommendation[];
    averageServiceMinutes: number;
    serviceDurationReport: ServiceDurationSummary[];
    forecastAccuracy: ForecastAccuracy;
    reportRange: { period: string; from: string; to: string };
    monthlyForecast: MonthlyForecast;
    importedDemandScenario?: ImportedDemandScenario | null;
    eventAdjustment: {
      date: string;
      demandMultiplier: number;
      events: { title: string; event_type: string; demand_multiplier: number }[];
      available: boolean;
    };
  }>(
    `/api/forecast/analytics?${search.toString()}`,
    recordEvaluation ? { method: "POST" } : undefined,
  );
}

export interface ImportedDemandScenario {
  date: string;
  importedRecords: number;
  averageServiceMinutes: number;
  model: HybridForecast["demandModel"];
  hourly: StaffingRecommendation[];
}
