import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { ApiError, apiRequest } from "@/shared/lib/apiClient";
import { supabaseClient } from "@/shared/lib/supabaseClient";
import {
  FORECAST_DATASET_TEMPLATE_HEADERS,
  parseForecastDatasetCsv,
  type ForecastImportRow,
} from "../services/forecastDatasetImport";
import { useFeedback } from "@/shared/components/FeedbackContext";

interface ModelStatus {
  id: string;
  n_train: number;
  n_test: number;
  r2_test: number | null;
  mae_test: number;
  baseline_mae: number;
  created_at: string;
}

interface TrainingResult {
  importedRecords: number;
  operationalRecords: number;
  trainingRecords: number;
  nTrain: number;
  nTest: number;
  r2Test: number;
  maeTest: number;
  rmseTest: number;
  baselineMae: number;
  baselineRmse: number;
  activated: boolean;
}

const IMPORT_BATCH_SIZE = 200;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MIN_TRAINING_RECORDS = 35;

export function ForecastDatasetImportPanel() {
  const { confirm } = useFeedback();
  const [rows, setRows] = useState<ForecastImportRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [status, setStatus] = useState<{
    recordCount: number;
    operationalRecordCount: number;
    activeModel: ModelStatus | null;
  } | null>(null);
  const [trainingResult, setTrainingResult] = useState<TrainingResult | null>(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [isTraining, setIsTraining] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [importProgress, setImportProgress] = useState(0);

  const loadStatus = useCallback(async () => {
    try {
      const result = await apiRequest<{
        recordCount: number;
        operationalRecordCount: number;
        activeModel: ModelStatus | null;
      }>("/api/forecast/dataset/status");
      setStatus(result);
    } catch (error) {
      setErrorMessage(error instanceof Error
        ? `${error.message} Apply migration 20261102110000_add_forecast_training_datasets.sql if the training tables are missing.`
        : "Unable to load training data status.");
    }
  }, []);

  useEffect(() => {
    // Load persisted training status on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStatus();

    const channel = supabaseClient
      .channel("forecast-training-status")
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "queue_entries",
      }, () => {
        void loadStatus();
      })
      .subscribe((connectionStatus) => {
        if (connectionStatus === "CHANNEL_ERROR" || connectionStatus === "TIMED_OUT") {
          console.error("Forecast training status realtime connection failed:", connectionStatus);
        }
      });

    return () => {
      void supabaseClient.removeChannel(channel);
    };
  }, [loadStatus]);

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setErrorMessage("");
    setMessage("");
    setTrainingResult(null);
    setRows([]);
    setFileName("");
    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage("CSV files must be 5 MB or smaller.");
      return;
    }
    try {
      const parsed = parseForecastDatasetCsv(await file.text());
      setRows(parsed);
      setFileName(file.name);
      setMessage(`${parsed.length.toLocaleString()} rows ready to import.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to read this CSV file.");
    }
  }

  function downloadTemplate() {
    const blob = new Blob([`${FORECAST_DATASET_TEMPLATE_HEADERS.join(",")}\r\n`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "lyn-co-forecast-training-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importRows() {
    if (!rows.length) return;
    setIsImporting(true);
    setImportProgress(0);
    setErrorMessage("");
    setMessage("");
    const importId = crypto.randomUUID();
    const sourceFile = fileName;
    const fileRowCount = rows.length;
    let inserted = 0;
    let duplicateCount = 0;
    let processedCount = 0;
    const writeImportAudit = async (outcome: "complete" | "partial" | "failed") => {
      await apiRequest("/api/forecast/dataset/import-audit", {
        method: "POST",
        body: JSON.stringify({
          importId,
          fileName: sourceFile,
          outcome,
          fileRowCount,
          processedCount,
          insertedCount: inserted,
          duplicateCount,
        }),
      });
    };

    try {
      try {
        for (let offset = 0; offset < rows.length; offset += IMPORT_BATCH_SIZE) {
          const batch = rows.slice(offset, offset + IMPORT_BATCH_SIZE);
          const result = await apiRequest<{ insertedCount: number; duplicateCount: number }>("/api/forecast/dataset/import", {
            method: "POST",
            body: JSON.stringify({ rows: batch }),
          });
          inserted += result.insertedCount;
          duplicateCount += result.duplicateCount;
          processedCount += batch.length;
          setImportProgress(Math.min(100, Math.round(((offset + batch.length) / rows.length) * 100)));
        }
      } catch (error) {
        let auditWarning = "";
        try {
          await writeImportAudit(processedCount > 0 ? "partial" : "failed");
        } catch (auditError) {
          console.error("Unable to record the partial forecast CSV import:", auditError);
          auditWarning = ` The import audit record could not be saved: ${auditError instanceof Error ? auditError.message : "unknown audit error"}`;
        }
        setErrorMessage(
          `${error instanceof Error ? error.message : "Import failed."} ${processedCount} of ${fileRowCount} rows were processed; ${inserted} new rows were saved and ${duplicateCount} duplicates skipped. Retrying safely skips duplicates.${auditWarning}`,
        );
        await loadStatus();
        return;
      }

      try {
        await writeImportAudit("complete");
      } catch (error) {
        setErrorMessage(
          `All ${processedCount} CSV rows were processed (${inserted} new and ${duplicateCount} duplicates), but the import audit log could not be confirmed: ${error instanceof Error ? error.message : "unknown audit error"}`,
        );
        await loadStatus();
        return;
      }

      setMessage(`${inserted.toLocaleString()} rows imported. Duplicates skipped. CSV import logged.`);
      setRows([]);
      setFileName("");
      await loadStatus();
    } finally {
      setIsImporting(false);
    }
  }

  async function trainModel() {
    setIsTraining(true);
    setTrainingResult(null);
    setErrorMessage("");
    setMessage("");
    try {
      const result = await apiRequest<{ result: TrainingResult }>("/api/forecast/dataset/train", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setTrainingResult(result.result);
      setMessage(
        `Model trained on ${result.result.trainingRecords.toLocaleString()} unique rows (${result.result.importedRecords.toLocaleString()} CSV and ${result.result.operationalRecords.toLocaleString()} completed system visits). ${result.result.activated ? "Model activated." : "The new model did not beat the holdout baseline and was saved inactive."}`,
      );
      await loadStatus();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to train the model.");
    } finally {
      setIsTraining(false);
    }
  }

  async function clearTrainingData() {
    if (!status || busy) return;
    if (!await confirm({
      title: "Clear forecasting training data?",
      message: `This permanently deletes ${recordCount.toLocaleString()} imported training rows and deactivates the current trained model. Live queue visits and service records are not changed. Upload a new CSV and retrain when ready.`,
      confirmLabel: "Clear training data",
      destructive: true,
    })) return;

    setIsClearing(true);
    setErrorMessage("");
    setMessage("");
    setTrainingResult(null);
    try {
      const result = await apiRequest<{ deletedCount: number; deactivatedModelCount: number }>("/api/forecast/dataset/clear", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setRows([]);
      setFileName("");
      setMessage(`${result.deletedCount.toLocaleString()} training rows removed; ${result.deactivatedModelCount} trained model${result.deactivatedModelCount === 1 ? "" : "s"} deactivated. Upload a fresh CSV to train again.`);
      await loadStatus();
    } catch (error) {
      if (error instanceof ApiError && error.code === "FORECAST_RESET_UNAVAILABLE") {
        setErrorMessage("The forecast reset function is unavailable. Check that the forecast reset migration is applied in Supabase.");
      } else if (error instanceof ApiError && error.code === "FORECAST_RESET_PERMISSION") {
        setErrorMessage("The API does not have permission to clear forecast data. Check the Supabase service-role configuration and reset function grant.");
      } else {
        setErrorMessage(error instanceof Error ? error.message : "Unable to clear forecasting training data.");
      }
    } finally {
      setIsClearing(false);
    }
  }

  const busy = isImporting || isTraining || isClearing;
  const recordCount = status?.recordCount ?? 0;
  const operationalRecordCount = status?.operationalRecordCount ?? 0;
  const availableRecordCount = recordCount + operationalRecordCount;
  const recordsNeeded = Math.max(0, MIN_TRAINING_RECORDS - availableRecordCount);

  return (
    <div className="space-y-3">
    <section className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm" aria-labelledby="forecast-dataset-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="forecast-dataset-title" className="text-base font-semibold text-[var(--color-ink)]">Training data</h2>
          <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Train wait-time predictions from completed system visits and optional CSV history.</p>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--app-ink-muted)]">Training records available</p>
          <p className="mt-1 text-xl font-bold text-[var(--color-ink)]">{status ? availableRecordCount.toLocaleString() : "—"}</p>
          <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
            {status
              ? recordsNeeded > 0 ? `${recordsNeeded} more to train` : "Ready to train"
              : errorMessage ? "Unavailable" : "Loading…"}
          </p>
          <p className="mt-1 max-w-48 text-[11px] leading-4 text-[var(--app-ink-muted)]">
            {recordCount.toLocaleString()} CSV · {operationalRecordCount.toLocaleString()} completed system visits
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <label className="block text-xs font-medium text-[var(--color-ink)]">
          CSV file
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => void selectFile(event)}
            disabled={busy}
            className="file-chooser-input mt-1 block w-full text-xs"
          />
          <span className="mt-1 block text-xs text-[var(--app-ink-muted)]">Use the template · 5 MB max · up to 20,000 rows</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={downloadTemplate} disabled={busy} className="min-h-9 rounded-lg border border-neutral-200 px-3 text-xs font-semibold text-[var(--color-ink)] disabled:opacity-50">
            CSV template
          </button>
          <button type="button" onClick={() => void importRows()} disabled={busy || rows.length === 0} className="min-h-9 rounded-lg bg-[var(--app-button)] px-3 text-xs font-semibold text-[var(--app-button-text)] hover:bg-[var(--app-button-hover)] disabled:cursor-not-allowed disabled:opacity-50">
            {isImporting ? `Importing ${importProgress}%` : rows.length ? `Import ${rows.length.toLocaleString()} rows` : "Import data"}
          </button>
          <button type="button" onClick={() => void trainModel()} disabled={busy || availableRecordCount < MIN_TRAINING_RECORDS} className="min-h-9 rounded-lg border border-neutral-200 px-3 text-xs font-semibold text-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-50">
            {isTraining ? "Training…" : "Train model"}
          </button>
          <button type="button" onClick={() => void clearTrainingData()} disabled={busy || !status || (recordCount === 0 && !status.activeModel)} className="min-h-9 rounded-lg border border-clay/40 px-3 text-xs font-semibold text-clay disabled:cursor-not-allowed disabled:opacity-50">
            {isClearing ? "Clearing…" : "Clear training data"}
          </button>
        </div>
      </div>

      {isImporting && (
        <div className="mt-4" role="status" aria-live="polite">
          <div className="mb-1 flex justify-between text-xs text-[var(--app-ink-muted)]"><span>Importing {fileName}</span><span>{importProgress}%</span></div>
          <progress className="h-2 w-full accent-sage-deep" max={100} value={importProgress}>{importProgress}%</progress>
        </div>
      )}
      {errorMessage && <p role="alert" className="mt-3 rounded-lg border border-clay/20 bg-clay-light p-2 text-xs text-clay">{errorMessage}</p>}
      {message && <p role="status" className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-2 text-xs text-[var(--color-ink)]">{message}</p>}

      {trainingResult && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Train / test rows" value={`${trainingResult.nTrain} / ${trainingResult.nTest}`} />
          <Metric label="Holdout R²" value={trainingResult.r2Test.toFixed(3)} />
          <Metric label="Model MAE" value={`${trainingResult.maeTest.toFixed(1)} min`} />
          <Metric label="Mean baseline MAE" value={`${trainingResult.baselineMae.toFixed(1)} min`} />
          <Metric label="Model RMSE" value={`${trainingResult.rmseTest.toFixed(1)} min`} />
          <Metric label="Mean baseline RMSE" value={`${trainingResult.baselineRmse.toFixed(1)} min`} />
        </div>
      )}
      {status?.activeModel && (!trainingResult || !trainingResult.activated) && (
        <p className="mt-4 text-sm text-[var(--app-ink-muted)]">
          Active wait-time MLR: {Number(status.activeModel.n_train).toLocaleString()} training / {Number(status.activeModel.n_test).toLocaleString()} holdout rows · holdout MAE {Number(status.activeModel.mae_test).toFixed(1)} min vs {Number(status.activeModel.baseline_mae).toFixed(1)} min baseline · R² {status.activeModel.r2_test === null ? "—" : Number(status.activeModel.r2_test).toFixed(3)} · trained {new Date(status.activeModel.created_at).toLocaleString()}.
        </p>
      )}
    </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[var(--app-surface-soft)] p-3">
      <p className="text-xs text-[var(--app-ink-muted)]">{label}</p>
      <p className="mt-1 font-semibold text-[var(--color-ink)]">{value}</p>
    </div>
  );
}
