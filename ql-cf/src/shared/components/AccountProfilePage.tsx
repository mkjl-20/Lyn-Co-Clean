import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Camera, Check, LogOut, Pencil, UserRound, X } from "lucide-react";
import { useAuth } from "@/shared/context/useAuth";
import { StatusBadge } from "./StatusBadge";
import { BackButton } from "./BackButton";
import { ProfilePhotoActions } from "./ProfilePhotoActions";
import { useFeedback } from "./FeedbackContext";
import { LogoutConfirmationDialog } from "./LogoutConfirmationDialog";
import { formatStaffRoles } from "@/shared/lib/staffRoles";
import { PhilippinePhoneInput } from "./PhilippinePhoneInput";
import { normalizePhilippinePhoneInput } from "@/shared/lib/philippinePhone";

export function AccountProfilePage({
  portalLabel,
  passwordPath,
  backPath,
  settingsPath,
  quickLinks = [],
  activityPath,
  profileKind = "staff",
  accessTitle = "My tools",
  wideLayout = false,
  removeCoverBackground = false,
  onEditingChange,
}: {
  portalLabel: string;
  passwordPath: string;
  backPath?: string;
  settingsPath?: string;
  quickLinks?: { label: string; path: string }[];
  activityPath?: string;
  profileKind?: "admin" | "staff";
  accessTitle?: string;
  wideLayout?: boolean;
  removeCoverBackground?: boolean;
  onEditingChange?: (isEditing: boolean) => void;
}) {
  const { currentUser, updateCurrentProfile, logout } = useAuth();
  const { confirm } = useFeedback();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(currentUser?.fullName ?? "");
  const [contactPhone, setContactPhone] = useState(normalizePhilippinePhoneInput(currentUser?.contactPhone ?? ""));
  const [contactEmail, setContactEmail] = useState(currentUser?.contactEmail ?? "");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState(currentUser?.avatarUrl ?? "");
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showLogoutConfirmation, setShowLogoutConfirmation] = useState(false);
  const [showPhotoActions, setShowPhotoActions] = useState(false);

  useEffect(() => {
    onEditingChange?.(isEditing);
  }, [isEditing, onEditingChange]);

  useEffect(() => {
    if (!avatarPreview.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(avatarPreview);
  }, [avatarPreview]);

  if (!currentUser) return null;

  const isAdminProfile = profileKind === "admin";
  const staffRoleLabel = currentUser.staffRole ? formatStaffRoles(currentUser.staffRole) : null;
  const roleLabel = currentUser.accountRole === "admin"
    ? ["Administrator", staffRoleLabel].filter(Boolean).join(" · ")
    : staffRoleLabel ?? formatStaffRoles(currentUser.staffRole);
  const displayAvatarUrl = isEditing ? avatarPreview : currentUser.avatarUrl;
  const hasNameChanged = fullName.trim() !== currentUser.fullName;
  const hasChanges = hasNameChanged
    || contactPhone !== normalizePhilippinePhoneInput(currentUser.contactPhone)
    || contactEmail.trim().toLowerCase() !== currentUser.contactEmail
    || avatarFile !== null
    || removeAvatar;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setErrorMessage("Enter your full name.");
      return;
    }
    if (!await confirm({
      title: "Save changes?",
      message: "Update your profile?",
      confirmLabel: "Save changes",
      cancelLabel: "Review changes",
    })) return;

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const cleanupWarning = await updateCurrentProfile({ fullName: trimmedName, contactPhone, contactEmail, avatarFile, removeAvatar });
      setFullName(trimmedName);
      setContactPhone(normalizePhilippinePhoneInput(contactPhone));
      setContactEmail(contactEmail.trim().toLowerCase());
      setAvatarFile(null);
      setRemoveAvatar(false);
      setSuccessMessage(cleanupWarning ?? "Profile updated.");
      setIsEditing(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to update your profile.");
    } finally {
      setIsSaving(false);
    }
  }

  function chooseAvatar(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErrorMessage("Choose a JPG, PNG, or WebP profile photo.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("Profile photos must be 2 MB or smaller.");
      return;
    }
    setErrorMessage(null);
    setAvatarFile(file);
    setRemoveAvatar(false);
    setAvatarPreview(URL.createObjectURL(file));
  }

  function beginEdit() {
    if (!currentUser) return;
    setFullName(currentUser.fullName);
    setContactPhone(normalizePhilippinePhoneInput(currentUser.contactPhone));
    setContactEmail(currentUser.contactEmail);
    setAvatarFile(null);
    setAvatarPreview(currentUser.avatarUrl);
    setRemoveAvatar(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsEditing(true);
  }

  function cancelEdit() {
    if (!currentUser) return;
    setFullName(currentUser.fullName);
    setContactPhone(normalizePhilippinePhoneInput(currentUser.contactPhone));
    setContactEmail(currentUser.contactEmail);
    setAvatarFile(null);
    setAvatarPreview(currentUser.avatarUrl);
    setRemoveAvatar(false);
    setErrorMessage(null);
    setIsEditing(false);
  }

  function handlePhotoChange(file: File) {
    chooseAvatar(file);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsEditing(true);
  }

  function removeProfilePhoto() {
    setAvatarFile(null);
    setAvatarPreview("");
    setRemoveAvatar(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsEditing(true);
  }

  async function handleLogout() {
    await logout();
    navigate("/lyn-co/login", { replace: true });
  }

  return (
    <>
    <main className={`account-profile-content pastel-pink-gradient-page flex min-h-full flex-col items-start px-3 py-4 text-ink sm:px-6 sm:py-6 ${isAdminProfile ? "admin-account-profile-page" : "justify-center"} ${isEditing ? "fixed inset-0 z-[120] overflow-y-auto bg-[var(--app-canvas)]" : ""}`}>
      {!isEditing && isAdminProfile && (
        <header className="mx-auto mb-5 w-full max-w-7xl">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--app-ink-muted)]">Account</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[var(--app-ink)] sm:text-3xl">System profile</h1>
          <p className="mt-1 text-sm text-[var(--app-ink-muted)]">Manage administrator details, security, and system tools.</p>
        </header>
      )}
      {!isEditing && !isAdminProfile && <div aria-hidden="true" className={`mx-auto mb-4 h-11 w-full ${wideLayout ? "max-w-7xl" : "max-w-3xl"}`} />}
      <div className={`mx-auto grid w-full items-start gap-4 ${wideLayout ? "max-w-7xl grid-cols-1 lg:grid-cols-12" : "max-w-3xl grid-cols-1"}`}>
        <section
          aria-labelledby="account-profile-name"
          role={isEditing ? "dialog" : undefined}
          aria-modal={isEditing ? true : undefined}
          className={`w-full overflow-hidden rounded-2xl border border-mist bg-white shadow-[0_18px_50px_rgba(30,35,30,0.1)] ${wideLayout ? "lg:col-span-7" : ""}`}
        >
          <div className={`relative ${isAdminProfile ? "h-12 sm:h-14" : "h-24 sm:h-32"} ${removeCoverBackground ? "bg-transparent" : "bg-gradient-to-r from-[var(--portal-theme-soft)] via-[var(--portal-theme-canvas)] to-[var(--portal-theme-soft)]"}`}>
            {isEditing ? (
              <div className="absolute inset-x-3 top-2 z-10 flex items-center justify-between sm:inset-x-5 sm:top-3">
                <button
                  type="button"
                  aria-label="Cancel profile changes"
                  title="Cancel"
                  onClick={cancelEdit}
                  disabled={isSaving}
                  className="ui-action-danger flex h-10 w-10 items-center justify-center rounded-full bg-white/90 shadow-sm disabled:opacity-50"
                >
                  <X size={18} aria-hidden="true" />
                </button>
                <span id="account-profile-name" className="rounded-full bg-white/80 px-3 py-1 text-sm font-semibold text-ink">Edit account</span>
                <button
                  type="submit"
                  form="account-profile-edit-form"
                  aria-label="Save profile changes"
                  title="Save"
                  disabled={isSaving || !hasChanges}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-accent)] text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check size={18} aria-hidden="true" />
                </button>
              </div>
            ) : backPath ? (
              <BackButton to={backPath} label="Back to dashboard" className="absolute left-3 top-2 z-10 text-ink hover:text-sage-deep sm:left-5 sm:top-3" />
            ) : null}
            <button
              type="button"
              onClick={() => setShowPhotoActions(true)}
              aria-label="Open profile photo options"
              className="group absolute bottom-0 left-4 z-10 flex h-[4.5rem] w-[4.5rem] translate-y-1/2 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-[var(--portal-theme-soft)] text-[var(--portal-theme-primary)] shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sage-deep sm:left-7 sm:h-20 sm:w-20"
            >
              {displayAvatarUrl
                ? <img src={displayAvatarUrl} alt="" className="h-full w-full object-cover" />
                : <UserRound size={36} strokeWidth={1.6} aria-hidden="true" />}
              <span className="absolute inset-0 flex items-center justify-center bg-ink/35 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <Camera size={20} aria-hidden="true" />
              </span>
            </button>
          </div>
          <div className="px-4 pb-4 pt-12 sm:px-7 sm:pb-6 sm:pt-14">
            {!isEditing && (
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <h2 id="account-profile-name" className="break-words font-display text-2xl font-semibold leading-tight text-ink sm:text-3xl">{currentUser.fullName}</h2>
                    <StatusBadge status={currentUser.isActive ? "active" : "inactive"}>
                      {currentUser.isActive ? "Active" : "Inactive"}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 break-all text-sm text-ink/55">@{currentUser.username}</p>
                  <span className="mt-3 inline-flex rounded-full bg-[var(--app-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--app-accent)]">{roleLabel}</span>
                  <button
                    type="button"
                    onClick={beginEdit}
                    className="mt-2 flex min-h-10 items-center gap-1.5 rounded-lg border border-mist px-3 text-xs font-semibold text-ink/75 transition hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-accent)]"
                  >
                    <Pencil size={14} aria-hidden="true" />
                    Edit profile
                  </button>
                </div>
              </div>
            )}
            {isEditing ? (
              <form id="account-profile-edit-form" onSubmit={(event) => void handleSubmit(event)} className="mt-5 space-y-3">
                {errorMessage && <p role="alert" className="dashboard-error-message">{errorMessage}</p>}
                <label className="block text-xs font-semibold text-ink/70">
                  Full name
                  <input
                    required
                    maxLength={100}
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    className="dashboard-filter-control mt-1.5 w-full text-sm"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink/70">
                  Contact phone <span className="font-normal text-ink/50">Optional</span>
                  <PhilippinePhoneInput
                    value={contactPhone}
                    onChange={setContactPhone}
                    className="mt-1.5"
                  />
                  <span className="mt-1 block font-normal text-ink/50">Contact only; not used for login or SMS.</span>
                </label>
                <label className="block text-xs font-semibold text-ink/70">
                  Alternate contact email <span className="font-normal text-ink/50">Optional</span>
                  <input
                    type="email"
                    maxLength={254}
                    value={contactEmail}
                    onChange={(event) => setContactEmail(event.target.value)}
                    className="dashboard-filter-control mt-1.5 w-full text-sm"
                  />
                </label>
              </form>
            ) : (
              <>
                {!isAdminProfile && (
                  <nav aria-label="Profile sections" className="mt-5 flex gap-1 overflow-x-auto text-sm">
                    <a href="#account-overview" className="shrink-0 rounded-lg bg-[var(--app-surface-soft)] px-3 py-2 font-semibold text-[var(--app-ink)]">Overview</a>
                    <a href="#account-access" className="shrink-0 rounded-lg px-3 py-2 text-ink/60 hover:bg-[var(--app-surface-soft)] hover:text-[var(--app-ink)]">Access</a>
                    {activityPath && <a href="#account-activity" className="shrink-0 rounded-lg px-3 py-2 text-ink/60 hover:bg-[var(--app-surface-soft)] hover:text-[var(--app-ink)]">Activity</a>}
                    <a href="#account-settings" className="shrink-0 rounded-lg px-3 py-2 text-ink/60 hover:bg-[var(--app-surface-soft)] hover:text-[var(--app-ink)]">Settings</a>
                  </nav>
                )}
                <h3 className="mb-2 mt-5 font-display text-base font-semibold text-[var(--app-ink)]">Account details</h3>
                <dl className="grid gap-3 border-t border-mist pt-4 text-sm sm:grid-cols-2">
                  <div id="account-overview" className={`min-w-0 rounded-lg px-3 py-2 ${isAdminProfile ? "bg-[var(--app-surface-soft)]" : "bg-[var(--app-canvas)]"}`}>
                    <dt className="text-[11px] text-ink/60">Name</dt>
                    <dd className="mt-0.5 break-words font-medium">{currentUser.fullName}</dd>
                  </div>
                  <div className={`min-w-0 rounded-lg px-3 py-2 ${isAdminProfile ? "bg-[var(--app-surface-soft)]" : "bg-[var(--app-canvas)]"}`}>
                    <dt className="text-[11px] text-ink/60">Username</dt>
                    <dd className="mt-0.5 break-all font-medium">{currentUser.username}</dd>
                  </div>
                  <div className={`min-w-0 rounded-lg px-3 py-2 ${isAdminProfile ? "bg-[var(--app-surface-soft)]" : "bg-[var(--app-canvas)]"}`}>
                    <dt className="text-[11px] text-ink/60">Account email</dt>
                    <dd className="mt-0.5 break-all font-medium">{currentUser.email || "Unavailable"}</dd>
                  </div>
                  <div className={`min-w-0 rounded-lg px-3 py-2 ${isAdminProfile ? "bg-[var(--app-surface-soft)]" : "bg-[var(--app-canvas)]"}`}>
                    <dt className="text-[11px] text-ink/60">Contact phone</dt>
                    <dd className="mt-0.5 break-all font-medium">{currentUser.contactPhone || "Not added"}</dd>
                  </div>
                </dl>
                {currentUser.contactEmail && (
                  <div className={`mt-2 rounded-lg px-3 py-2 text-sm ${isAdminProfile ? "bg-[var(--app-surface-soft)]" : "bg-[var(--app-canvas)]"}`}>
                    <p className="text-[11px] text-ink/60">Alternate contact email</p>
                    <p className="mt-0.5 break-all font-medium">{currentUser.contactEmail}</p>
                  </div>
                )}
                <section id="account-settings" aria-labelledby="account-settings-title" className="mt-3 rounded-lg border border-mist bg-[var(--app-canvas)] p-3">
                  <h2 id="account-settings-title" className="text-sm font-semibold">{isAdminProfile ? "Security & system settings" : "System settings"}</h2>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <Link to={passwordPath} className="flex min-h-11 items-center justify-between rounded-lg border border-mist bg-[var(--app-surface)] px-3 text-sm font-semibold text-ink/70 transition hover:bg-[var(--app-surface-soft)] hover:text-ink">
                      <span>Change password</span>
                      <span aria-hidden="true">›</span>
                    </Link>
                    {settingsPath && (
                      <Link to={settingsPath} className="flex min-h-10 items-center justify-between rounded-lg border border-mist bg-[var(--app-surface)] px-3 text-sm font-semibold text-sage-deep transition hover:bg-sage-light">
                        <span>Settings &amp; branding</span>
                        <span aria-hidden="true">›</span>
                      </Link>
                    )}
                  </div>
                </section>
              </>
            )}
            {successMessage && <p role="status" className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{successMessage}</p>}
            {!isEditing && !isAdminProfile && <p className="mt-3 text-center text-xs text-ink/55">{portalLabel}</p>}
          </div>
        </section>
        {!isEditing && quickLinks.length > 0 && (
          <section id="account-access" aria-labelledby="account-access-title" className={`w-full rounded-2xl border border-mist bg-white p-4 shadow-sm sm:p-6 ${wideLayout ? "lg:col-span-5" : ""}`}>
            <h2 id="account-access-title" className="font-display text-lg font-semibold text-ink">{accessTitle}</h2>
            <p className="mt-1 text-sm text-ink/60">
              {profileKind === "admin"
                ? "Open the main tools for running the salon."
                : "Jump to the work information you use most."}
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {quickLinks.map((item) => (
                <Link key={item.path} to={item.path} className="flex min-h-12 items-center justify-between gap-2 rounded-lg border border-mist px-4 text-sm font-semibold text-ink/75 transition hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-accent)]">
                  <span className="min-w-0 truncate">{item.label}</span>
                  <span aria-hidden="true">›</span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {!isEditing && activityPath && (
          <section id="account-activity" aria-labelledby="account-activity-title" className={`w-full rounded-2xl border border-mist bg-white p-4 shadow-sm sm:p-6 ${wideLayout ? "lg:col-span-7" : ""}`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 id="account-activity-title" className="font-display text-lg font-semibold text-ink">{isAdminProfile ? "Recent admin activity" : "My recent activity"}</h2>
                <p className="mt-1 text-sm text-ink/60">Review the latest administrator actions in the audit log.</p>
              </div>
              <Link to={activityPath} className="shrink-0 rounded-full bg-[var(--app-accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--app-accent)] hover:opacity-80">View log</Link>
            </div>
          </section>
        )}
        {!isEditing && <button
          type="button"
          onClick={() => setShowLogoutConfirmation(true)}
          className={`portal-account-signout inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border bg-[var(--app-surface)] px-3 text-sm font-semibold transition ${wideLayout ? "lg:col-span-5" : ""}`}
        >
          <LogOut size={15} aria-hidden="true" />
          Log out
        </button>}
      </div>
    </main>
    {showPhotoActions && (
      <ProfilePhotoActions
        photoUrl={displayAvatarUrl}
        onChangePhoto={handlePhotoChange}
        onRemovePhoto={removeProfilePhoto}
        onClose={() => setShowPhotoActions(false)}
        variant="dialog"
      />
    )}
    {showLogoutConfirmation && (
      <LogoutConfirmationDialog
        onCancel={() => setShowLogoutConfirmation(false)}
        onConfirm={handleLogout}
      />
    )}
    </>
  );
}
