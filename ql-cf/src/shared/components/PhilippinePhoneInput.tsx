import type { InputHTMLAttributes } from "react";
import { formatPhilippinePhoneInput, normalizePhilippinePhoneInput } from "@/shared/lib/philippinePhone";

interface PhilippinePhoneInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  autoComplete?: InputHTMLAttributes<HTMLInputElement>["autoComplete"];
  required?: boolean;
  readOnly?: boolean;
}

export function PhilippinePhoneInput({
  id,
  value,
  onChange,
  className = "",
  autoComplete = "tel",
  required = false,
  readOnly = false,
}: PhilippinePhoneInputProps) {
  return (
    <div className={`phone-number-field flex min-h-11 w-full items-center overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] transition ${readOnly ? "opacity-70" : ""} ${className}`}>
      <span aria-hidden="true" className="flex min-h-10 shrink-0 items-center border-r border-[var(--app-border)] bg-[var(--app-accent-soft)] px-3 text-sm font-semibold text-[var(--app-ink)]">
        +63
      </span>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete={autoComplete}
        required={required}
        readOnly={readOnly}
        maxLength={13}
        pattern="9[0-9]{9}"
        title="Enter the 10 digits after +63, starting with 9."
        value={formatPhilippinePhoneInput(value)}
        onChange={(event) => onChange(normalizePhilippinePhoneInput(event.target.value))}
        placeholder="9XX XXX XXXX"
        className="phone-number-input min-h-10 min-w-0 flex-1 border-0 bg-transparent px-3 py-2 text-sm text-[var(--app-ink)] outline-none focus:outline-none focus:ring-0 focus:shadow-none"
      />
    </div>
  );
}
