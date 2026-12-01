import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { RefreshCw } from "lucide-react";
import { buildCustomerQueueUrl } from "@/shared/lib/queueQr";

interface QueueQrGeneratorProps {
  queueUrl: string;
}

export function QueueQrGenerator({ queueUrl }: QueueQrGeneratorProps) {
  const [qrDataUrl, setQrDataUrl] = useState<{ url: string; data: string; refreshCount: number } | null>(null);
  const [qrError, setQrError] = useState<{ url: string; message: string; refreshCount: number } | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);
  const joinUrl = queueUrl.trim();
  const isLocalOnlyUrl = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(joinUrl);
  const isLanPreview = /^https?:\/\/\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/|$)/i.test(joinUrl);
  const directQueueUrl = (() => {
    try {
      return buildCustomerQueueUrl(joinUrl);
    } catch {
      return "";
    }
  })();
  const hasCurrentQr = qrDataUrl?.url === joinUrl && qrDataUrl.refreshCount === refreshCount;
  const hasCurrentError = qrError?.url === joinUrl && qrError.refreshCount === refreshCount;
  const isGenerating = Boolean(directQueueUrl && !hasCurrentQr && !hasCurrentError);

  useEffect(() => {
    let mounted = true;

    let validUrl: string;
    try {
      validUrl = buildCustomerQueueUrl(joinUrl.trim());
    } catch {
      return () => {
        mounted = false;
      };
    }

    QRCode.toDataURL(validUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 320,
      color: { dark: "#262626", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (mounted) setQrDataUrl({ url: joinUrl, data: dataUrl, refreshCount });
      })
      .catch((error: unknown) => {
        console.error("Queue QR generation failed:", error);
        if (mounted) setQrError({ url: joinUrl, message: "Couldn't create the QR code. Check the queue link and try again.", refreshCount });
      });

    return () => {
      mounted = false;
    };
  }, [joinUrl, refreshCount]);

  const currentQr = qrDataUrl?.url === joinUrl && qrDataUrl.refreshCount === refreshCount ? qrDataUrl.data : "";
  const currentError = qrError?.url === joinUrl && qrError.refreshCount === refreshCount
    ? qrError.message
    : (() => {
      try {
        buildCustomerQueueUrl(joinUrl.trim());
        return null;
      } catch {
        return "Enter a valid website address for your queue.";
      }
    })();

  return (
    <div className="mt-3 rounded-xl border border-mist bg-porcelain/60 p-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-md bg-white p-2 ring-1 ring-mist">
          {currentQr ? (
            <img src={currentQr} alt="QR code for joining the queue" className="h-full w-full" />
          ) : currentError ? (
            <p role="alert" className="text-center text-sm text-clay">{currentError}</p>
          ) : (
            <div role="status" aria-label={isGenerating ? "Generating queue QR code" : "Queue QR code preview"} className="h-full w-full animate-pulse rounded bg-[var(--app-surface-soft)]" />
          )}
        </div>
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold text-ink">Queue link</h3>
          {directQueueUrl ? (
            <a href={directQueueUrl} className="mt-1 block break-all text-xs font-semibold text-sage-deep underline underline-offset-2">
              {directQueueUrl}
            </a>
          ) : (
            <p className="mt-1 break-all text-xs text-ink/65">Enter a queue address above.</p>
          )}
          {isLocalOnlyUrl && (
            <p className="mt-2 text-xs text-[var(--app-ink-muted)]" role="status">
              This address only opens on this computer. To test with your phone, use your computer&apos;s Wi-Fi address or the live site address.
            </p>
          )}
          {isLanPreview && (
            <p className="mt-2 text-xs text-ink/60">Make sure your phone is connected to the same Wi-Fi network.</p>
          )}
          {directQueueUrl && !isGenerating && (
            <button
              type="button"
              onClick={() => setRefreshCount((count) => count + 1)}
              disabled={isGenerating}
              className="mt-3 inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-mist px-3 text-xs font-semibold text-ink/75 transition hover:bg-sage-light disabled:cursor-wait disabled:opacity-50"
            >
              <RefreshCw size={14} aria-hidden="true" className={isGenerating ? "animate-spin" : ""} />
              {isGenerating ? "Refreshing…" : "Refresh QR code"}
            </button>
          )}
          {currentQr && (
            <a
              href={currentQr}
              download="lyn-and-co-salon-and-spa-queue-qr.png"
              className="dashboard-primary-action mt-2 inline-flex min-h-9 items-center justify-center rounded-md px-3 text-xs font-semibold"
            >
              Download QR code
            </a>
          )}
          <p className="mt-2 text-xs text-ink/55">
            After changing the public address, refresh and download a new QR. Previously printed QR codes cannot change their destination.
          </p>
        </div>
      </div>
    </div>
  );
}