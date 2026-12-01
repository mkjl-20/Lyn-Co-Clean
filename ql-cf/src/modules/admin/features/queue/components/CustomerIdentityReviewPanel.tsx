import { useCallback, useEffect, useState } from "react";
import { useFeedback } from "@/shared/components/FeedbackContext";
import {
  fetchCustomerIdentityReviews,
  reviewCustomerIdentityMatch,
  type CustomerIdentityReview,
} from "../services/customerIdentityReviewService";

function formatReviewDate(value: string) {
  return new Date(value).toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function CustomerIdentityReviewPanel() {
  const { confirm, notify } = useFeedback();
  const [reviews, setReviews] = useState<CustomerIdentityReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      setReviews(await fetchCustomerIdentityReviews());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to load possible customer matches.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchCustomerIdentityReviews()
      .then((items) => {
        if (active) setReviews(items);
      })
      .catch((error: unknown) => {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Unable to load possible customer matches.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function handleReview(review: CustomerIdentityReview, action: "confirm" | "dismiss") {
    if (processingId) return;
    if (action === "confirm" && !await confirm({
      title: "Confirm these are the same customer?",
      message: "Future bookings for these account and phone identities will be grouped. Existing visit history will not be changed.",
      confirmLabel: "Link future bookings",
      cancelLabel: "Review later",
    })) return;

    setProcessingId(review.id);
    try {
      await reviewCustomerIdentityMatch(review.id, action);
      setReviews((current) => current.filter((item) => item.id !== review.id));
      notify("success", action === "confirm"
        ? "Future bookings will be grouped under the same customer."
        : "Possible match dismissed.");
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to save the identity review.");
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <section className="space-y-4">
      <header className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 shadow-[var(--app-shadow)]">
        <h2 className="font-display text-xl font-semibold">Possible customer matches</h2>
        <p className="mt-1 text-sm text-[var(--app-ink-muted)]">
          Suggestions come from a matching name and browser token with a different phone number. This is only a clue; confirm with the customer before linking. Confirmed links affect future bookings only.
        </p>
        <button
          type="button"
          onClick={() => void loadReviews()}
          disabled={loading}
          className="mt-3 min-h-10 rounded-lg border border-[var(--app-border)] px-3 text-sm font-semibold disabled:opacity-50"
        >
          Refresh
        </button>
      </header>

      {errorMessage && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{errorMessage}</p>}
      {loading ? (
        <p role="status" className="py-8 text-center text-sm text-[var(--app-ink-muted)]">Loading possible matches…</p>
      ) : reviews.length === 0 ? (
        <p className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-6 text-center text-sm text-[var(--app-ink-muted)]">
          No possible matches need review.
        </p>
      ) : (
        <ul className="space-y-3">
          {reviews.map((review) => (
            <li key={review.id} className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 shadow-[var(--app-shadow)]">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--app-ink-muted)]">
                Suggested {formatReviewDate(review.created_at)}
              </p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {[review.candidate_entry, review.queue_entry].map((entry) => (
                  <article key={entry.id} className="rounded-xl border border-[var(--app-border)] bg-[var(--app-canvas)] p-3">
                    <p className="font-semibold">{entry.customer_name}</p>
                    <p className="mt-1 text-sm text-[var(--app-ink-muted)]">
                      {entry.contact_number || "No phone"} · Ticket {entry.ticket_number}
                    </p>
                    <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
                      {entry.customer_account_id ? "Account booking" : "Guest booking"} · {formatReviewDate(entry.created_at)}
                    </p>
                    <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Visit status: {entry.status.replaceAll("_", " ")}</p>
                  </article>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={processingId !== null}
                  onClick={() => void handleReview(review, "confirm")}
                  className="min-h-10 rounded-lg bg-[var(--app-accent)] px-3 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {processingId === review.id ? "Saving…" : "Same customer"}
                </button>
                <button
                  type="button"
                  disabled={processingId !== null}
                  onClick={() => void handleReview(review, "dismiss")}
                  className="min-h-10 rounded-lg border border-[var(--app-border)] px-3 text-sm font-semibold disabled:opacity-50"
                >
                  Not the same
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
