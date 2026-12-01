import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleAlert } from "lucide-react";
import { FeedbackContext, type ConfirmationOptions, type NotificationKind } from "./FeedbackContext";

interface Notification {
  id: number;
  kind: NotificationKind;
  message: string;
}

interface PendingConfirmation extends ConfirmationOptions {
  id: number;
  resolve: (confirmed: boolean) => void;
}

let nextNotificationId = 0;
let nextConfirmationId = 0;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [confirmations, setConfirmations] = useState<PendingConfirmation[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const activeErrorIds = useRef(new Set<number>());
  const confirmationsRef = useRef<PendingConfirmation[]>([]);
  const activeConfirmation = confirmations[0];

  useEffect(() => {
    confirmationsRef.current = confirmations;
  }, [confirmations]);

  const dismissNotification = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    activeErrorIds.current.delete(id);
    setNotifications((current) => current.filter((notification) => notification.id !== id));
  }, []);

  const notify = useCallback((kind: NotificationKind, message: string) => {
    if (kind === "error") {
      activeErrorIds.current.forEach((errorId) => {
        const timer = timers.current.get(errorId);
        if (timer) clearTimeout(timer);
        timers.current.delete(errorId);
      });
      activeErrorIds.current.clear();
      setNotifications((current) => current.filter((notification) => notification.kind !== "error"));
    }

    const id = ++nextNotificationId;
    if (kind === "error") activeErrorIds.current.add(id);
    setNotifications((current) => [...current, { id, kind, message }]);
    timers.current.set(id, setTimeout(() => dismissNotification(id), 4500));
  }, [dismissNotification]);

  const confirm = useCallback((options: ConfirmationOptions) => new Promise<boolean>((resolve) => {
    setConfirmations((current) => [...current, { ...options, id: ++nextConfirmationId, resolve }]);
  }), []);

  const closeConfirmation = useCallback((confirmed: boolean) => {
    const [currentConfirmation, ...remaining] = confirmationsRef.current;
    if (!currentConfirmation) return;
    confirmationsRef.current = remaining;
    currentConfirmation.resolve(confirmed);
    setConfirmations(remaining);
  }, []);

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    confirmationsRef.current.forEach((confirmation) => confirmation.resolve(false));
  }, []);

  useEffect(() => {
    if (!activeConfirmation) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeConfirmation(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeConfirmation, closeConfirmation]);

  return (
    <FeedbackContext.Provider value={{ notify, confirm }}>
      {children}
      {createPortal(
        <>
          <div className="pointer-events-none fixed right-4 top-4 z-[200] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite" aria-relevant="additions">
            {notifications.map((notification) => {
              const isError = notification.kind === "error";
              return (
                <div
                  key={notification.id}
                  role={isError ? "alert" : "status"}
                  className={`pointer-events-auto flex min-h-14 items-center gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${isError ? "border-[color-mix(in_srgb,var(--app-danger)_35%,transparent)] bg-[var(--app-danger-soft)] text-[var(--app-danger)]" : "border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]"}`}
                >
                  <span aria-hidden="true" className="shrink-0 font-bold">{isError ? "!" : "✓"}</span>
                  <p className="min-w-0 flex-1 break-words">{notification.message}</p>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={() => dismissNotification(notification.id)}
                    className="dashboard-icon-control inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-current/70 hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
          {activeConfirmation && (
            <div className="themed-modal-backdrop fixed inset-0 z-[1200] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeConfirmation(false); }}>
              <section
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={`confirmation-title-${activeConfirmation.id}`}
                aria-describedby={`confirmation-message-${activeConfirmation.id}`}
                className={`w-full border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] shadow-2xl ${
                  activeConfirmation.layout === "destructive"
                    ? "max-w-md overflow-hidden rounded-3xl"
                    : "max-w-sm rounded-2xl p-5"
                }`}
              >
                {activeConfirmation.layout === "destructive" ? (
                  <>
                    <div className="flex items-start gap-4 p-5 sm:p-6">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--app-danger-soft)] text-[var(--app-danger)]">
                        <CircleAlert size={22} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 pt-0.5">
                        <h2 id={`confirmation-title-${activeConfirmation.id}`} className="font-display text-xl font-semibold">
                          {activeConfirmation.title ?? "Please confirm"}
                        </h2>
                        <p id={`confirmation-message-${activeConfirmation.id}`} className="mt-2 text-sm leading-6 text-[var(--app-ink-muted)]">
                          {activeConfirmation.message}
                        </p>
                      </div>
                    </div>
                    <div className="grid gap-2 border-t border-[var(--app-border)] bg-[var(--app-canvas)] p-4 sm:grid-cols-2">
                      <button type="button" autoFocus onClick={() => closeConfirmation(false)} className="form-cancel-action min-h-12 rounded-xl px-4 text-sm font-semibold">
                        {activeConfirmation.cancelLabel ?? "Keep my place"}
                      </button>
                      <button type="button" onClick={() => closeConfirmation(true)} className="ui-button-danger min-h-12 rounded-xl px-4 text-sm font-semibold">
                        {activeConfirmation.confirmLabel ?? "Confirm"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 id={`confirmation-title-${activeConfirmation.id}`} className="font-display text-lg font-semibold">{activeConfirmation.title ?? "Please confirm"}</h2>
                    <p id={`confirmation-message-${activeConfirmation.id}`} className="mt-2 text-sm leading-6 text-[var(--app-ink-muted)]">{activeConfirmation.message}</p>
                    <div className="mt-5 flex justify-end gap-2">
                      <button type="button" onClick={() => closeConfirmation(false)} className="form-cancel-action min-h-10 rounded-lg px-4 text-sm font-semibold">{activeConfirmation.cancelLabel ?? "Cancel"}</button>
                      <button type="button" autoFocus onClick={() => closeConfirmation(true)} className={`min-h-10 rounded-lg px-4 text-sm font-semibold ${activeConfirmation.confirmButtonVariant === "neutral" ? "ui-action-cancel" : activeConfirmation.destructive ? "ui-button-danger" : "bg-[var(--app-button)] text-[var(--app-button-text)] hover:bg-[var(--app-button-hover)]"}`}>{activeConfirmation.confirmLabel ?? "Confirm"}</button>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}
        </>,
        document.body,
      )}
    </FeedbackContext.Provider>
  );
}
