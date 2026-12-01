import { useState } from "react";
import { createPortal } from "react-dom";

interface LogoutConfirmationDialogProps {
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export function LogoutConfirmationDialog({ onCancel, onConfirm }: LogoutConfirmationDialogProps) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleConfirm() {
    if (isConfirming) return;
    setIsConfirming(true);
    setErrorMessage(null);
    try {
      await onConfirm();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to log out.");
    } finally {
      setIsConfirming(false);
    }
  }

  return createPortal(
    <div className="themed-modal-backdrop fixed inset-0 z-[100] flex min-h-screen items-center justify-center p-4">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-label="Confirm log out"
        aria-describedby="logout-dialog-description"
        className="w-full max-w-xs overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] text-center text-[var(--app-ink)] shadow-xl"
      >
        <div className="px-5 pb-5 pt-4">
          <p id="logout-dialog-description" className="mt-2 text-base font-medium leading-6 text-ink">
            Are you sure you want to log out?
          </p>
          {errorMessage && (
            <p role="alert" className="mt-2 text-sm leading-5 text-[var(--app-danger)]">
              {errorMessage}
            </p>
          )}
        </div>
        <div className="flex border-t border-mist">
          <button
            type="button"
            disabled={isConfirming}
            onClick={onCancel}
            className="logout-dialog-cancel min-h-12 flex-1 border-r border-[var(--app-border)] bg-[var(--app-surface)] px-3 text-base font-semibold transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isConfirming}
            onClick={() => void handleConfirm()}
            className="portal-account-signout min-h-12 flex-1 bg-[var(--app-surface)] px-3 text-base font-semibold transition-colors disabled:opacity-50"
          >
            {isConfirming ? "Logging out…" : "Log out"}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
