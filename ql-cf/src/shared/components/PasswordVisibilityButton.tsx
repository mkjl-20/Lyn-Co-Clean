import { Eye, EyeOff } from "lucide-react";

export function PasswordVisibilityButton({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  const label = visible ? "Hide password" : "Show password";

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={visible}
      title={label}
      className="dashboard-icon-control password-visibility-control absolute right-2 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-ink/55 transition-colors hover:text-sage-deep focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
    >
      {visible
        ? <EyeOff size={18} strokeWidth={1.8} aria-hidden="true" />
        : <Eye size={18} strokeWidth={1.8} aria-hidden="true" />}
    </button>
  );
}
