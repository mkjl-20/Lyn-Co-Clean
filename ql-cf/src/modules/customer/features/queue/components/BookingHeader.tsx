import { Link } from "react-router-dom";
import { PortalAccountMenu } from "@/shared/components/PortalAccountMenu";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";

const BOOKING_STEPS = ["Visit type", "Your details", "Services", "Review & confirm"] as const;

interface BookingHeaderProps {
  activeStep?: number;
  logoDataUrl: string;
  kioskMode?: boolean;
  authLoading?: boolean;
  customer?: {
    fullName: string;
    identifier: string;
    onSignOut: () => Promise<void>;
  };
}

export function BookingHeader({ activeStep, logoDataUrl, kioskMode = false, authLoading = false, customer }: BookingHeaderProps) {
  const brand = (
    <>
      {logoDataUrl && <SalonLogoImage src={logoDataUrl} alt="" className="h-9 w-9 rounded-xl object-contain" />}
      Lyn &amp; Co
    </>
  );

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--app-border)] bg-[color-mix(in_srgb,var(--app-surface)_94%,transparent)] backdrop-blur-md">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        {kioskMode ? (
          <div className="flex min-w-0 items-center gap-2 font-display text-xl font-semibold text-[var(--app-ink)]">{brand}</div>
        ) : (
          <Link to="/" className="flex min-w-0 items-center gap-2 font-display text-xl font-semibold text-[var(--app-ink)]">
            {brand}
          </Link>
        )}
        {!kioskMode && (
          <nav aria-label="Customer account and appearance" className="flex shrink-0 items-center gap-1">
            {customer ? (
              <PortalAccountMenu
                fullName={customer.fullName}
                identifier={customer.identifier}
                roleLabel="Customer"
                isActive
                accountHref="/customer-account"
                onSignOut={customer.onSignOut}
              />
            ) : !authLoading && (
              <Link
                to="/customer-account"
                className="inline-flex min-h-11 items-center justify-center rounded-full px-3 text-xs font-semibold text-[var(--app-ink)] transition hover:bg-[var(--app-accent-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:text-sm"
              >
                Log in
              </Link>
            )}
          </nav>
        )}
      </div>
      {activeStep !== undefined && (
        <div className="mx-auto max-w-6xl px-4 pb-3 sm:px-6 lg:px-8">
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2" aria-hidden="true">
            {BOOKING_STEPS.map((step, index) => (
              <span
                key={step}
                className="booking-progress-bar"
                aria-current={index === activeStep ? "step" : undefined}
                data-complete={index < activeStep}
              />
            ))}
          </div>
          <p className="mt-2 text-center text-xs font-medium text-[var(--app-ink-muted)] md:hidden">
            Step {activeStep + 1} of {BOOKING_STEPS.length} · {BOOKING_STEPS[activeStep]}
          </p>
          <ol className="mt-2 hidden grid-cols-4 gap-2 md:grid" aria-label="Booking steps">
            {BOOKING_STEPS.map((step, index) => (
              <li
                key={step}
                aria-current={index === activeStep ? "step" : undefined}
                className={`text-center text-xs font-medium ${
                  index === activeStep ? "text-[var(--app-accent)]" : "text-[var(--app-ink-muted)]"
                }`}
              >
                {index + 1}. {step}
              </li>
            ))}
          </ol>
        </div>
      )}
    </header>
  );
}
