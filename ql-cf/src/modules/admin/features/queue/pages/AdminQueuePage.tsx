import { useCallback, useEffect, useRef, useState } from "react";
import { QueueOverview } from "../components/Queueoverview";
import { LiveSalonMap } from "../components/LiveSalonMap";
import { StationQueueBoard } from "../components/StationQueueBoard";
import { StationManagement } from "../components/Stationmanagement";
import { CustomerIdentityReviewPanel } from "../components/CustomerIdentityReviewPanel";

type QueueControlTab = "live" | "manage" | "stations" | "map" | "identity-review";

const queueControlTabs: { id: QueueControlTab; label: string }[] = [
  { id: "live", label: "Live Queue" },
  { id: "manage", label: "Manage Queue" },
  { id: "stations", label: "Stations" },
  { id: "map", label: "Salon Map" },
  { id: "identity-review", label: "Possible Matches" },
];

export function AdminQueuePage() {
  const [activeTab, setActiveTab] = useState<QueueControlTab>("live");
  const [selectedServiceItemId, setSelectedServiceItemId] = useState<string | null>(null);
  const [queueRevision, setQueueRevision] = useState(0);
  const queuePanelRef = useRef<HTMLElement>(null);
  const clearSelectedServiceItem = useCallback(() => setSelectedServiceItemId(null), []);
  const openCustomerManagement = useCallback((serviceItemId: string) => {
    setSelectedServiceItemId(serviceItemId);
    setActiveTab("manage");
  }, []);

  useEffect(() => {
    if (queuePanelRef.current) queuePanelRef.current.scrollTop = 0;
  }, [activeTab]);

  return (
    <main className="pastel-pink-gradient-page h-full min-h-0 overflow-hidden p-3 text-ink sm:p-4">
      <div className="mx-auto flex h-full min-h-0 w-full flex-col gap-3">
        <header className="admin-page-heading flex shrink-0 flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Queue control</h1>
            <p className="mt-1 text-sm text-[var(--app-ink-muted)]">Manage the live queue, stations, and salon map.</p>
          </div>
        </header>
        <div>
          <div
            className="admin-tab-bar -mx-3 w-auto sm:-mx-4"
            role="tablist"
            aria-label="Queue control sections"
          >
            {queueControlTabs.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`queue-tab-${id}`}
                aria-selected={activeTab === id}
                aria-controls={`queue-panel-${id}`}
                onClick={() => setActiveTab(id)}
                className="flex min-h-12 items-center justify-center px-3 text-sm font-semibold transition-colors duration-200 sm:px-4"
              >
                <span className="text-center">{label}</span>
              </button>
            ))}
          </div>
        </div>
        <section ref={queuePanelRef} id={`queue-panel-${activeTab}`} role="tabpanel" aria-labelledby={`queue-tab-${activeTab}`} className="admin-scroll-content min-h-0 flex-1 overflow-y-auto">
          {activeTab === "live" && (
            <div>
              <StationQueueBoard
                refreshVersion={queueRevision}
                onSelectCustomer={openCustomerManagement}
              />
            </div>
          )}
          {activeTab === "manage" && (
            <div className="space-y-4">
              <QueueOverview
                selectedServiceItemId={selectedServiceItemId}
                onExternalCustomerSelected={clearSelectedServiceItem}
                onQueueChanged={() => setQueueRevision((revision) => revision + 1)}
              />
            </div>
          )}
          {activeTab === "stations" && <StationManagement />}
          {activeTab === "map" && (
            <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 shadow-[var(--app-shadow)] sm:p-4">
              <h2 className="mb-3 text-base font-semibold text-[var(--color-ink)]">Customer service seats</h2>
              <LiveSalonMap />
            </section>
          )}
          {activeTab === "identity-review" && <CustomerIdentityReviewPanel />}
        </section>
      </div>
    </main>
  );
}
