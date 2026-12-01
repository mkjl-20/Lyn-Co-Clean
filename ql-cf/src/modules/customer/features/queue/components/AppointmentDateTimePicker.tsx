import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import type { SalonHours } from "@/shared/lib/salonHours";
import { formatSalonTime, lastAppointmentTime } from "@/shared/lib/salonHours";

interface AppointmentDateTimePickerProps {
  date: string;
  time: string;
  salonHours: SalonHours | null;
  salonHoursError: string | null;
  serviceSummary: string;
  durationSummary: string;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
}

interface AppointmentDateOption {
  value: string;
  weekday: string;
  day: number;
  isToday: boolean;
}

interface AppointmentTimeOption {
  value: string;
  label: string;
  period: "Morning" | "Afternoon" | "Evening";
  isPast: boolean;
}

function toLocalDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isPastAppointment(date: string, time: string) {
  const scheduled = new Date(`${date}T${time}:00`);
  return !Number.isNaN(scheduled.getTime()) && scheduled.getTime() <= Date.now();
}

export function AppointmentDateTimePicker({
  date,
  time,
  salonHours,
  salonHoursError,
  serviceSummary,
  durationSummary,
  onDateChange,
  onTimeChange,
}: AppointmentDateTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const dateOptions = useMemo<AppointmentDateOption[]>(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return Array.from({ length: 14 }, (_, index) => {
      const optionDate = new Date(today);
      optionDate.setDate(today.getDate() + index);
      return {
        value: toLocalDateString(optionDate),
        weekday: new Intl.DateTimeFormat("en-PH", { weekday: "short" }).format(optionDate),
        day: optionDate.getDate(),
        isToday: index === 0,
      };
    });
  }, []);
  const timeOptions = useMemo<AppointmentTimeOption[]>(() => {
    if (!salonHours) return [];

    const [openingHour, openingMinute] = salonHours.openingTime.split(":").map(Number);
    const [closingHour, closingMinute] = lastAppointmentTime(salonHours.closingTime).split(":").map(Number);
    const firstMinute = Math.ceil((openingHour * 60 + openingMinute) / 30) * 30;
    const finalMinute = closingHour * 60 + closingMinute;
    const options: AppointmentTimeOption[] = [];

    for (let minute = firstMinute; minute <= finalMinute; minute += 30) {
      const hour = Math.floor(minute / 60);
      const minuteOfHour = minute % 60;
      const value = `${String(hour).padStart(2, "0")}:${String(minuteOfHour).padStart(2, "0")}`;
      options.push({
        value,
        label: formatSalonTime(value),
        period: hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening",
        isPast: isPastAppointment(date, value),
      });
    }

    return options;
  }, [date, salonHours]);
  const timeGroups = (["Morning", "Afternoon", "Evening"] as const)
    .map((period) => ({
      period,
      options: timeOptions.filter((option) => option.period === period),
    }))
    .filter((group) => group.options.length > 0);
  const formattedDate = date
    ? new Date(`${date}T00:00:00`).toLocaleDateString("en-PH", { weekday: "long", month: "short", day: "numeric" })
    : "";
  const monthLabel = date
    ? new Date(`${date}T00:00:00`).toLocaleDateString("en-PH", { month: "long", year: "numeric" })
    : "Choose a date";

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    const trigger = triggerRef.current;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLButtonElement>("[data-appointment-close]")?.focus();
    });
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setIsOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [isOpen]);

  function openPicker() {
    if (!date) onDateChange(dateOptions[0].value);
    setIsOpen(true);
  }

  function selectDate(nextDate: string) {
    onDateChange(nextDate);
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={openPicker}
        className="appointment-picker-trigger mt-3 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent-soft)] text-[var(--app-accent)]">
          <CalendarDays size={18} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[var(--app-ink)]">
            {date && time ? `${formattedDate} · ${formatSalonTime(time)}` : "Pick a date and time"}
          </span>
          <span className="mt-0.5 block text-xs text-[var(--app-ink-muted)]">
            {date && !time ? `${formattedDate} · choose a time` : date && time ? "Tap to change your appointment" : "Choose a time that works for you"}
          </span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
      </button>

      {isOpen && createPortal(
        <div
          className="themed-modal-backdrop appointment-picker-backdrop fixed inset-0 z-[120] flex items-end justify-center sm:items-center sm:p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="appointment-picker-title"
            className="appointment-picker-sheet flex w-full max-w-[500px] flex-col overflow-hidden rounded-t-2xl border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] shadow-xl sm:rounded-2xl"
          >
            <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--app-border)] bg-[var(--app-surface)] px-4">
              <button
                type="button"
                data-appointment-close
                aria-label="Close appointment picker"
                onClick={() => setIsOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--app-accent)] hover:bg-[var(--app-accent-soft)]"
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <h2 id="appointment-picker-title" className="font-display text-base font-semibold text-[var(--app-ink)]">
                Pick a date and time
              </h2>
            </header>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-accent-soft)] px-3 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--app-accent)]">Your visit</p>
                <p className="mt-1 truncate text-sm font-semibold text-[var(--app-ink)]">{serviceSummary || "Choose a service first"}</p>
                <p className="mt-0.5 text-xs text-[var(--app-ink-muted)]">About {durationSummary}</p>
              </div>

              {salonHoursError ? (
                <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
                  Unable to load salon hours: {salonHoursError}
                </p>
              ) : !salonHours ? (
                <p role="status" className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-sm text-[var(--app-ink-muted)]">
                  Loading salon hours…
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-display text-sm font-semibold text-[var(--app-ink)]">{monthLabel}</h3>
                    <label className="flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-2 text-xs font-semibold text-[var(--app-ink-muted)]">
                      <CalendarDays size={15} aria-hidden="true" />
                      <span className="sr-only">Choose another date</span>
                      <input
                        type="date"
                        aria-label="Choose another appointment date"
                        value={date}
                        min={toLocalDateString(new Date())}
                        onChange={(event) => selectDate(event.target.value)}
                        className="appointment-date-input w-[118px] border-0 bg-transparent p-0 text-xs text-[var(--app-ink)] outline-none"
                      />
                    </label>
                  </div>

                  <div className="appointment-date-strip flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Upcoming appointment dates">
                    {dateOptions.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={date === option.value}
                        onClick={() => selectDate(option.value)}
                        className={`appointment-date-chip shrink-0 rounded-xl border px-2 py-2 text-center transition ${
                          date === option.value
                            ? "border-[var(--app-accent)] bg-[var(--app-button)] text-[var(--app-button-text)]"
                            : "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink-muted)] hover:bg-[var(--app-accent-soft)]"
                        }`}
                      >
                        <span className="block text-[10px]">{option.isToday ? "Today" : option.weekday}</span>
                        <span className="mt-0.5 block text-sm font-semibold">{option.day}</span>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-4">
                    {timeGroups.map((group) => (
                      <section key={group.period} aria-label={`${group.period} appointment times`}>
                        <h3 className="mb-2 text-xs font-semibold text-[var(--app-ink-muted)]">{group.period}</h3>
                        <div className="grid grid-cols-3 gap-2">
                          {group.options.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              disabled={option.isPast}
                              aria-pressed={time === option.value}
                              onClick={() => onTimeChange(option.value)}
                              className={`appointment-time-slot rounded-lg border px-2 text-xs transition ${
                                time === option.value
                                  ? "border-[var(--app-accent)] bg-[var(--app-button)] font-semibold text-[var(--app-button-text)]"
                                  : option.isPast
                                    ? "cursor-not-allowed border-[var(--app-border)] bg-[var(--app-accent-soft)] text-[var(--app-ink-muted)] line-through"
                                    : "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] hover:bg-[var(--app-accent-soft)]"
                              }`}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </section>
                    ))}
                    {timeGroups.length === 0 && (
                      <p role="status" className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-3 text-sm text-[var(--app-ink-muted)]">
                        No appointment times are available for this date.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            <footer className="shrink-0 border-t border-[var(--app-border)] bg-[var(--app-surface)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              <p className="mb-2 truncate text-xs text-[var(--app-ink-muted)]">
                {serviceSummary || "Choose a service"}{durationSummary && durationSummary !== "—" ? ` · about ${durationSummary}` : ""}
              </p>
              <button
                type="button"
                disabled={!date || !time || Boolean(salonHoursError)}
                onClick={() => setIsOpen(false)}
                className="min-h-11 w-full rounded-lg bg-[var(--app-button)] px-4 text-sm font-semibold text-[var(--app-button-text)] transition hover:bg-[var(--app-button-hover)] disabled:cursor-not-allowed disabled:bg-[var(--app-accent-soft)] disabled:text-[var(--app-ink-muted)]"
              >
                {date && time ? "Use this time" : "Choose a time to continue"}
              </button>
            </footer>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
