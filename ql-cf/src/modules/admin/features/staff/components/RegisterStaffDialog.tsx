import { useState, type FormEvent } from "react";
import { createStaffAccount } from "../services/adminService";
import { PasswordVisibilityButton } from "../../../../../shared/components/PasswordVisibilityButton";

interface StaffRoleOption {
  role_key: string;
  label: string;
}

const STAFF_ROLES: StaffRoleOption[] = [
  { role_key: "hairstylist", label: "Hairstylist" },
  { role_key: "nail_technician", label: "Nail Technician" },
  { role_key: "pedicurist", label: "Pedicurist" },
  { role_key: "receptionist", label: "Receptionist" },
];

export function RegisterStaffDialog({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [staffRoles, setStaffRoles] = useState<string[]>([STAFF_ROLES[0].role_key]);
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      if (staffRoles.length === 0 || staffRoles.length > 2) {
        setErrorMessage("Choose one or two staff role tags.");
        return;
      }
      await createStaffAccount({ username, fullName, staffRoles, temporaryPassword });
      onSuccess();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to create account.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <input
        placeholder="Username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        className="w-full rounded-md border px-3 py-2"
        required
      />
      <input
        placeholder="Full name"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        className="w-full rounded-md border px-3 py-2"
        required
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Staff role tags (choose up to 2)</legend>
        {STAFF_ROLES.map((role) => (
          <label key={role.role_key} className="flex items-center gap-2 rounded-lg border border-mist px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={staffRoles.includes(role.role_key)}
              disabled={!staffRoles.includes(role.role_key) && staffRoles.length >= 2}
              onChange={() => setStaffRoles((current) => current.includes(role.role_key)
                ? current.filter((value) => value !== role.role_key)
                : current.length < 2 ? [...current, role.role_key] : current)}
              className="size-4 accent-sage-deep"
            />
            {role.label}
          </label>
        ))}
      </fieldset>
      <div className="relative">
        <input
          type={showPassword ? "text" : "password"}
          placeholder="Temporary password"
          value={temporaryPassword}
          onChange={(e) => setTemporaryPassword(e.target.value)}
          className="w-full rounded-md border px-3 py-2 pr-11"
          required
        />
        <PasswordVisibilityButton
          visible={showPassword}
          onToggle={() => setShowPassword((visible) => !visible)}
        />
      </div>
      {errorMessage && <p role="alert" className="text-sm text-clay">{errorMessage}</p>}
      <button type="submit" disabled={isSubmitting} className="dashboard-primary-action w-full rounded-lg py-2 font-semibold disabled:opacity-50">
        {isSubmitting ? "Creating…" : "Create staff account"}
      </button>
    </form>
  );
}