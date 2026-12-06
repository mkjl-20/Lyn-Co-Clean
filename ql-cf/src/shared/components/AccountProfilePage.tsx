import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Camera, History, KeyRound, Pencil, UserRound } from "lucide-react";
import { useAuth } from "@/shared/context/useAuth";
import { StatusBadge } from "./StatusBadge";
import { ProfilePhotoActions } from "./ProfilePhotoActions";
import { useFeedback } from "./FeedbackContext";
import { formatStaffRoles } from "@/shared/lib/staffRoles";
import { PhilippinePhoneInput } from "./PhilippinePhoneInput";
import { normalizePhilippinePhoneInput } from "@/shared/lib/philippinePhone";
import "./accountProfile.css";

export function AccountProfilePage({
  passwordPath,
  historyPath,
  profileKind = "staff",
  children,
}: {
  passwordPath: string;
  historyPath?: string;
  profileKind?: "admin" | "staff";
  children?: ReactNode;
}) {
  const { currentUser, updateCurrentProfile } = useAuth();
  const { confirm } = useFeedback();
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
  const [showPhotoActions, setShowPhotoActions] = useState(false);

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
  const profileDetails = [
    { label: "Full name", value: currentUser.fullName },
    { label: "Username", value: currentUser.username },
    { label: "Account email", value: currentUser.email || "Unavailable" },
    { label: "Contact phone", value: currentUser.contactPhone || "Not added" },
    { label: "Alternate contact email", value: currentUser.contactEmail || "Not added" },
  ];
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

  function handlePhotoChange(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErrorMessage("Choose a JPG, PNG, or WebP profile photo.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("Profile photos must be 2 MB or smaller.");
      return;
    }
    if (!isEditing) beginEdit();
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

  function removeProfilePhoto() {
    if (!isEditing) beginEdit();
    setAvatarFile(null);
    setAvatarPreview("");
    setRemoveAvatar(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsEditing(true);
  }

  return (
    <main className="account-profile">
      <header className="account-profile__heading">
        <h1>{isAdminProfile ? "My account" : "My profile"}</h1>
      </header>

      <div className="account-profile__layout">
        <aside className="account-profile__sidebar">
          <section className="account-profile__card account-profile__identity" aria-labelledby="profile-identity">
            <button
              type="button"
              onClick={() => setShowPhotoActions(true)}
              aria-label="Open profile photo options"
              className="account-profile__avatar"
            >
              {displayAvatarUrl
                ? <img src={displayAvatarUrl} alt="" />
                : <UserRound size={34} strokeWidth={1.5} aria-hidden="true" />}
              <span><Camera size={15} aria-hidden="true" /></span>
            </button>
            <div className="min-w-0">
              <h2 id="profile-identity">{currentUser.fullName}</h2>
              <p className="account-profile__username">@{currentUser.username}</p>
            </div>
            <div className="account-profile__roles">
              <span>{roleLabel}</span>
              <StatusBadge status={currentUser.isActive ? "active" : "inactive"}>
                {currentUser.isActive ? "Active" : "Inactive"}
              </StatusBadge>
            </div>
          </section>

          <section className="account-profile__card account-profile__actions" aria-labelledby="profile-settings">
            <h2 id="profile-settings">Account settings</h2>
            <Link to={passwordPath} className="account-profile__action">
              <KeyRound size={17} aria-hidden="true" /><span>Change password</span><ArrowRight size={15} aria-hidden="true" />
            </Link>
            {historyPath && (
              <Link to={historyPath} className="account-profile__action">
                <History size={17} aria-hidden="true" /><span>Service history</span><ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
          </section>
        </aside>

        <section className="account-profile__card account-profile__details" aria-labelledby="profile-details">
          <div className="account-profile__details-header">
            <h2 id="profile-details">{isEditing ? "Edit profile" : "Account details"}</h2>
            {!isEditing && (
              <button type="button" onClick={beginEdit} className="account-profile__button">
                <Pencil size={15} aria-hidden="true" /> Edit profile
              </button>
            )}
          </div>

          {errorMessage && <p role="alert" className="dashboard-error-message">{errorMessage}</p>}
          {successMessage && <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{successMessage}</p>}

          {isEditing ? (
            <form onSubmit={(event) => void handleSubmit(event)} className="account-profile__form">
              <label>
                Full name
                <input required maxLength={100} value={fullName} onChange={(event) => setFullName(event.target.value)} className="dashboard-filter-control w-full" />
              </label>
              <label>
                Contact phone <span className="font-normal">(optional)</span>
                <PhilippinePhoneInput value={contactPhone} onChange={setContactPhone} />
                <small>For contact purposes only.</small>
              </label>
              <label>
                Alternate contact email <span className="font-normal">(optional)</span>
                <input type="email" maxLength={254} value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} className="dashboard-filter-control w-full" />
              </label>
              <div className="account-profile__form-actions">
                <button type="button" onClick={cancelEdit} disabled={isSaving} className="account-profile__button">Cancel</button>
                <button type="submit" disabled={isSaving || !hasChanges} className="account-profile__button account-profile__button--primary">
                  {isSaving ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
          ) : (
            <dl className="account-profile__fields">
              {profileDetails.map(({ label, value }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>

      {children}

      {showPhotoActions && (
        <ProfilePhotoActions
          photoUrl={displayAvatarUrl}
          onChangePhoto={handlePhotoChange}
          onRemovePhoto={removeProfilePhoto}
          onClose={() => setShowPhotoActions(false)}
          variant="dialog"
        />
      )}
    </main>
  );
}
