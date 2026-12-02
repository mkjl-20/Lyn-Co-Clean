import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { ArrowRight, Check, LoaderCircle, LogOut, Pencil, ShieldCheck, TicketCheck, UserRound, X } from "lucide-react";
import { supabaseClient } from "@/shared/lib/supabaseClient";
import { ApiError, apiRequest } from "@/shared/lib/apiClient";
import { BackButton } from "@/shared/components/BackButton";
import { ProfilePhotoActions } from "@/shared/components/ProfilePhotoActions";
import { PasswordVisibilityButton } from "@/shared/components/PasswordVisibilityButton";
import { useAuth } from "@/shared/context/useAuth";
import { PhilippinePhoneInput } from "@/shared/components/PhilippinePhoneInput";
import { useFeedback } from "@/shared/components/FeedbackContext";
import { removeObsoleteProfileAvatars, uploadProfileAvatar } from "@/shared/lib/profileAvatar";
import { LogoutConfirmationDialog } from "@/shared/components/LogoutConfirmationDialog";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import { DEFAULT_SALON_MARK_SRC, useSalonBranding } from "@/shared/context/SalonBrandingContext";

type AccountMode = "phone-entry" | "verify-customer-phone" | "login" | "register" | "verify-signup" | "verify-password" | "verify-phone-link" | "verify-profile-phone" | "set-password" | "set-signup-password" | "privacy-consent";

const CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION = "customer-account-v1";

interface CustomerTransaction {
  id: string;
  ticket_number: string | null;
  subtotal: number;
  discount_amount: number;
  total_amount: number;
  payment_method: string;
  created_at: string;
  pos_transaction_items: { service_name: string; quantity: number }[];
}

interface CustomerQueueTicket {
  id: string;
  ticket_number: number;
  status: "waiting" | "in_service";
  position: number | null;
}

function normalizePhilippinePhone(value: string) {
  const digits = value.replace(/\D/g, "");
  if (/^09\d{9}$/.test(digits)) return { local: digits, international: `+63${digits.slice(1)}` };
  if (/^639\d{9}$/.test(digits)) return { local: `0${digits.slice(2)}`, international: `+${digits}` };
  return null;
}

function meetsCustomerPasswordRequirements(password: string) {
  return password.length >= 8
    && /[A-Za-z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password);
}

function CustomerAuthIllustration({
  className = "",
}: {
  className?: string;
}) {
  const { logoDataUrl } = useSalonBranding();

  return (
    <div className={`customer-auth-hero relative overflow-hidden ${className}`}>
      <img
        src="/salon-login-illustration.svg"
        alt=""
        aria-hidden="true"
        className="theme-aware-image absolute inset-0 h-full w-full object-cover"
      />
      <div className="login-visual-wash absolute inset-0" aria-hidden="true" />
      <SalonLogoImage
        src={logoDataUrl || DEFAULT_SALON_MARK_SRC}
        alt="Lyn & Co Salon and Spa logo"
        className="theme-aware-image absolute left-4 top-4 z-10 h-12 w-12 rounded-xl border border-[var(--salon-brand-border,var(--portal-theme-border))] bg-[var(--salon-brand-surface,var(--portal-theme-surface))] object-contain p-1.5 shadow-sm sm:left-5 sm:top-5"
      />
    </div>
  );
}

function GuestQueueOption() {
  return (
    <div className="mt-3 space-y-2 text-center text-xs text-ink/60">
      <p>or</p>
      <p>
        <Link
          to="/join-queue"
          className="font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2"
        >
          Join the queue as a guest
        </Link>
      </p>
    </div>
  );
}

export function CustomerAccountPage({
  initialMode = "login",
  phoneOnly = false,
}: {
  initialMode?: AccountMode;
  phoneOnly?: boolean;
}) {
  const navigate = useNavigate();
  const { confirm, notify } = useFeedback();
  const { user, loading: authLoading, logout } = useAuth();
  const customerUser = user?.user_metadata?.account_role === "customer" ? user : null;
  const customerName = String(customerUser?.user_metadata?.full_name ?? customerUser?.email?.split("@")[0] ?? "Customer");
  const customerPhone = String(
    customerUser?.user_metadata?.contact_number
      ?? normalizePhilippinePhone(customerUser?.phone ?? "")?.local
      ?? "Not provided",
  );
  const customerContactEmail = typeof customerUser?.user_metadata?.contact_email === "string"
    ? customerUser.user_metadata.contact_email
    : customerUser?.email && !customerUser.email.endsWith("@lynq.internal") ? customerUser.email : "";
  const customerAvatarUrl = typeof customerUser?.user_metadata?.avatar_url === "string"
    ? customerUser.user_metadata.avatar_url
    : "";
  const [mode, setMode] = useState<AccountMode>(initialMode);
  const [displayName, setDisplayName] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [privacyConsentAccepted, setPrivacyConsentAccepted] = useState(false);
  const [pendingAccountSetup, setPendingAccountSetup] = useState<{ displayName: string; contactNumber: string; contactEmail: string } | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const verificationInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [pendingPhone, setPendingPhone] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [transactions, setTransactions] = useState<CustomerTransaction[]>([]);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [activeQueueTicket, setActiveQueueTicket] = useState<CustomerQueueTicket | null>(null);
  const [activeQueueTicketLoading, setActiveQueueTicketLoading] = useState(false);
  const [activeQueueTicketError, setActiveQueueTicketError] = useState<string | null>(null);
  const [accountPrivacyChecking, setAccountPrivacyChecking] = useState(Boolean(customerUser));
  const [accountPrivacyError, setAccountPrivacyError] = useState<string | null>(null);
  const [promotionalSmsOptIn, setPromotionalSmsOptIn] = useState(false);
  const [promotionalSmsLoading, setPromotionalSmsLoading] = useState(false);
  const [promotionalSmsSaving, setPromotionalSmsSaving] = useState(false);
  const [promotionalSmsError, setPromotionalSmsError] = useState<string | null>(null);
  const [isEditingCustomerAccount, setIsEditingCustomerAccount] = useState(false);
  const [customerProfileName, setCustomerProfileName] = useState("");
  const [customerProfilePhone, setCustomerProfilePhone] = useState("");
  const [isSavingCustomerProfile, setIsSavingCustomerProfile] = useState(false);
  const [pendingProfileUpdate, setPendingProfileUpdate] = useState<{
    displayName: string;
    contactNumber: string;
    contactEmail: string;
    avatarFile: File | null;
    removeAvatar: boolean;
  } | null>(null);
  const [customerProfileEmail, setCustomerProfileEmail] = useState("");
  const [customerAvatarFile, setCustomerAvatarFile] = useState<File | null>(null);
  const [customerAvatarPreview, setCustomerAvatarPreview] = useState("");
  const [removeCustomerAvatar, setRemoveCustomerAvatar] = useState(false);
  const [showCustomerPhotoActions, setShowCustomerPhotoActions] = useState(false);
  const [showLogoutConfirmation, setShowLogoutConfirmation] = useState(false);
  const displayCustomerAvatarUrl = isEditingCustomerAccount ? customerAvatarPreview : customerAvatarUrl;
  const hasCustomerProfileChanges = customerProfileName.trim() !== customerName
    || normalizePhilippinePhone(customerProfilePhone)?.international
      !== normalizePhilippinePhone(customerPhone)?.international
    || customerProfileEmail.trim().toLowerCase() !== customerContactEmail.trim().toLowerCase()
    || customerAvatarFile !== null
    || removeCustomerAvatar;
  const isVerificationMode = mode === "verify-signup"
    || mode === "verify-customer-phone"
    || mode === "verify-password"
    || mode === "verify-phone-link"
    || mode === "verify-profile-phone"
    || mode === "set-password";
  const isPhoneAuthMode = mode === "phone-entry" || mode === "verify-customer-phone";
  const pendingPhoneDisplay = normalizePhilippinePhone(pendingPhone)?.international
    .replace(/^(\+63)(9\d{2})(\d{3})(\d{4})$/, "$1 $2 $3 $4")
    ?? pendingPhone;

  useEffect(() => {
    if (!customerAvatarPreview.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(customerAvatarPreview);
  }, [customerAvatarPreview]);

  async function handleCancelVerification() {
    if (!await confirm({
      title: "Cancel verification?",
      message: "Cancel and discard this code?",
      confirmLabel: "Cancel verification",
      cancelLabel: "Keep verifying",
      destructive: true,
      confirmButtonVariant: "neutral",
    })) return;

    setVerificationCode("");
    setPendingPhone("");
    setPendingProfileUpdate(null);
    setPassword("");
    setConfirmPassword("");
    setPrivacyConsentAccepted(false);
    setErrorMessage(null);
    setMessage(null);
    if (mode === "verify-customer-phone") {
      setMode("phone-entry");
    } else if (customerUser) {
      setMode("login");
    } else {
      setMode("login");
      navigate("/");
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: { session }, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      if (!session) return;
      if (active) setTransactionsLoading(true);
      const sessionUser = session.user;
      if (sessionUser.user_metadata?.account_role !== "customer") {
        if (active) {
          setTransactionsLoading(false);
          setAccountPrivacyChecking(false);
        }
        return;
      }

      if (active) {
        setMode("login");
        setAccountPrivacyChecking(true);
      }
      let status: { privacyConsentRequired: boolean };
      try {
        status = await apiRequest<{ privacyConsentRequired: boolean }>("/api/customer/account");
      } catch (error) {
        if (active) {
          setAccountPrivacyError(error instanceof Error ? error.message : "Unable to check your account privacy settings.");
          setAccountPrivacyChecking(false);
        }
        return;
      }
      if (active && status.privacyConsentRequired) {
        const setupName = typeof sessionUser.user_metadata?.full_name === "string"
          ? sessionUser.user_metadata.full_name
          : "";
        const setupPhone = typeof sessionUser.user_metadata?.contact_number === "string"
            ? sessionUser.user_metadata.contact_number
            : normalizePhilippinePhone(sessionUser.phone ?? "")?.local ?? "";
        const setupEmail = typeof sessionUser.user_metadata?.contact_email === "string"
          ? sessionUser.user_metadata.contact_email
          : "";
        setPendingAccountSetup({ displayName: setupName, contactNumber: setupPhone, contactEmail: setupEmail });
        setDisplayName(setupName);
        setContactNumber(setupPhone);
        setContactEmail(setupEmail);
        setMode("privacy-consent");
        return;
      }
      if (active) setAccountPrivacyChecking(false);
      if (active) setPromotionalSmsLoading(true);
      if (active) {
        setActiveQueueTicketLoading(true);
        setActiveQueueTicketError(null);
      }
      try {
        const preference = await apiRequest<{ promotionalSmsOptIn: boolean }>(
          "/api/customer/account/marketing-preference",
        );
        if (active) setPromotionalSmsOptIn(preference.promotionalSmsOptIn);
      } catch (error) {
        if (active) {
          setPromotionalSmsError(error instanceof Error ? error.message : "Unable to load promotional SMS preferences.");
        }
      } finally {
        if (active) setPromotionalSmsLoading(false);
      }
      const [transactionsResult, ticketResult] = await Promise.allSettled([
        apiRequest<{ transactions: CustomerTransaction[] }>("/api/customer/transactions"),
        apiRequest<{ ticket: CustomerQueueTicket | null }>("/api/customer/active-queue-ticket"),
      ]);
      if (!active) return;
      if (transactionsResult.status === "fulfilled") {
        setTransactions(transactionsResult.value.transactions);
      } else {
        console.error("Customer transaction history load failed:", transactionsResult.reason);
        notify("error", transactionsResult.reason instanceof Error
          ? transactionsResult.reason.message
          : "Unable to load transaction history.");
      }
      if (ticketResult.status === "fulfilled") {
        setActiveQueueTicket(ticketResult.value.ticket);
      } else {
        console.error("Customer active ticket load failed:", ticketResult.reason);
        setActiveQueueTicketError(ticketResult.reason instanceof Error
          ? ticketResult.reason.message
          : "Unable to load your active queue ticket.");
      }
    })()
      .catch((error: unknown) => {
        if (active) {
          notify("error", error instanceof Error ? error.message : "Unable to load transaction history.");
          setAccountPrivacyChecking(false);
        }
      })
      .finally(() => {
        if (active) setTransactionsLoading(false);
        if (active) setActiveQueueTicketLoading(false);
      });
    const { data: { subscription } } = supabaseClient.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setMode("set-password");
        setMessage("Choose a new password for your account.");
        setErrorMessage(null);
      }
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [notify]);

  async function updatePromotionalSmsPreference(nextValue: boolean) {
    if (promotionalSmsSaving) return;
    setPromotionalSmsSaving(true);
    setPromotionalSmsError(null);
    try {
      const response = await apiRequest<{ promotionalSmsOptIn: boolean }>(
        "/api/customer/account/marketing-preference",
        {
          method: "PATCH",
          body: JSON.stringify({ promotionalSmsOptIn: nextValue }),
        },
      );
      setPromotionalSmsOptIn(response.promotionalSmsOptIn);
    } catch (error) {
      setPromotionalSmsError(error instanceof Error ? error.message : "Unable to update promotional SMS preferences.");
    } finally {
      setPromotionalSmsSaving(false);
    }
  }

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setResendSeconds((remaining) => Math.max(0, remaining - 1));
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function sendCustomerCode() {
    const phone = normalizePhilippinePhone(contactNumber);
    if (!phone || isSendingCode) {
      if (!phone) setErrorMessage("Enter a valid Philippine mobile number.");
      return;
    }

    setIsSendingCode(true);
    setErrorMessage(null);
    setMessage(null);
    try {
      const { error } = await supabaseClient.auth.signInWithOtp({
        phone: phone.international,
        options: {
          shouldCreateUser: true,
          data: {
            account_role: "customer",
            contact_number: phone.local,
          },
        },
      });
      if (error) throw error;
      setPendingPhone(phone.local);
      setVerificationCode("");
      setResendSeconds(30);
      setMode("verify-customer-phone");
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to send a verification code.");
    } finally {
      setIsSendingCode(false);
    }
  }

  async function sendPasswordVerification(phoneValue: string) {
    const phone = normalizePhilippinePhone(phoneValue);
    if (!phone || isSendingCode) {
      if (!phone) setErrorMessage("Enter a valid Philippine mobile number.");
      return;
    }

    setIsSendingCode(true);
    setErrorMessage(null);
    setMessage(null);
    try {
      const { error } = await supabaseClient.auth.signInWithOtp({
        phone: phone.international,
        options: { shouldCreateUser: false },
      });
      if (error) throw error;
      setPendingPhone(phone.local);
      setVerificationCode("");
      setMode("verify-password");
      setMessage(`Code sent to ${phone.local}.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to send a verification code.");
    } finally {
      setIsSendingCode(false);
    }
  }

  async function handleResendCode() {
    const phone = normalizePhilippinePhone(pendingPhone);
    if (!phone || isSendingCode) return;
    setIsSendingCode(true);
    setErrorMessage(null);
    setMessage(null);
    try {
      const { error } = mode === "verify-customer-phone"
        ? await supabaseClient.auth.signInWithOtp({
            phone: phone.international,
            options: {
              shouldCreateUser: true,
              data: {
                account_role: "customer",
                contact_number: phone.local,
              },
            },
          })
        : mode === "verify-phone-link" || mode === "verify-profile-phone"
        ? await supabaseClient.auth.updateUser({ phone: phone.international })
        : await supabaseClient.auth.signInWithOtp({
            phone: phone.international,
            options: { shouldCreateUser: false },
          });
      if (error) throw error;
      if (mode === "verify-customer-phone") setResendSeconds(30);
      setMessage(`Code resent to ${phone.local}.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to resend the verification code.");
    } finally {
      setIsSendingCode(false);
    }
  }

  async function beginPasswordChange() {
    if (!await confirm({
      title: "Change your password?",
      message: "Send a code to change your password?",
      confirmLabel: "Continue",
      cancelLabel: "Not now",
    })) return;

    const linkedPhone = normalizePhilippinePhone(customerUser?.phone ?? "");
    if (linkedPhone) {
      await sendPasswordVerification(linkedPhone.local);
      return;
    }

    if (customerUser?.email) {
      if (isSendingCode) return;
      setIsSendingCode(true);
      setErrorMessage(null);
      setMessage(null);
      try {
        const response = await apiRequest<{ message: string }>("/api/auth/password-reset", {
          method: "POST",
          body: JSON.stringify({ email: customerUser.email }),
        });
        setMessage(response.message);
      } catch (error) {
        notify("error", error instanceof Error ? error.message : "Unable to send a password reset link.");
      } finally {
        setIsSendingCode(false);
      }
      return;
    }

    const accountPhone = normalizePhilippinePhone(customerPhone);
    if (!accountPhone || !customerUser) {
      setErrorMessage("Add a valid mobile number to your customer account before changing the password.");
      return;
    }
    if (isSendingCode) return;

    setIsSendingCode(true);
    setErrorMessage(null);
    setMessage(null);
    try {
      const { error } = await supabaseClient.auth.updateUser({ phone: accountPhone.international });
      if (error) throw error;
      setPendingPhone(accountPhone.local);
      setVerificationCode("");
      setMode("verify-phone-link");
      setMessage(`Verify ${accountPhone.local} by SMS to link it to your account and change your password.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to verify your mobile number.");
    } finally {
      setIsSendingCode(false);
    }
  }

  async function saveCustomerProfile(
    displayNameValue: string,
    contactNumberValue: string,
    contactEmailValue: string,
    avatarFile: File | null,
    removeAvatar: boolean,
  ) {
    if (!customerUser) throw new Error("Log in to update your customer profile.");
    const contactEmail = contactEmailValue.trim().toLowerCase();
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      throw new Error("Enter a valid contact email address or leave it blank.");
    }
    const avatarUrl = avatarFile
      ? await uploadProfileAvatar(customerUser.id, avatarFile)
      : removeAvatar ? null : customerAvatarUrl || null;
    const response = await apiRequest<{ account: { display_name: string; contact_number: string } }>("/api/customer/account", {
      method: "PATCH",
      body: JSON.stringify({ displayName: displayNameValue, contactNumber: contactNumberValue }),
    });
    const { error } = await supabaseClient.auth.updateUser({
      data: {
        ...customerUser.user_metadata,
        full_name: response.account.display_name,
        contact_number: response.account.contact_number,
        contact_email: contactEmail || null,
        avatar_url: avatarUrl,
      },
    });
    if (error) throw error;
    setCustomerProfileName(response.account.display_name);
    setCustomerProfilePhone(response.account.contact_number);
    setCustomerProfileEmail(contactEmail);
    setCustomerAvatarFile(null);
    setCustomerAvatarPreview("");
    setRemoveCustomerAvatar(false);
    setIsEditingCustomerAccount(false);
    setPendingProfileUpdate(null);
    if (avatarFile || removeAvatar) {
      try {
        await removeObsoleteProfileAvatars(customerUser.id, avatarUrl);
        setMessage("Profile information updated.");
      } catch (error) {
        console.error("Customer profile was updated, but obsolete profile photos could not be removed:", error);
        setMessage("Profile updated, but an older profile photo could not be removed.");
      }
    } else {
      setMessage("Profile information updated.");
    }
  }

  function chooseCustomerAvatar(file?: File) {
    if (!file) return false;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErrorMessage("Choose a JPG, PNG, or WebP profile photo.");
      return false;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("Profile photos must be 2 MB or smaller.");
      return false;
    }
    setErrorMessage(null);
    setCustomerAvatarFile(file);
    setCustomerAvatarPreview(URL.createObjectURL(file));
    setRemoveCustomerAvatar(false);
    return true;
  }

  async function handleCustomerLogout() {
    await logout();
    navigate("/", { replace: true });
  }

  async function handleSaveCustomerProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerUser || isSavingCustomerProfile) return;
    const name = customerProfileName.trim();
    const phone = normalizePhilippinePhone(customerProfilePhone);
    const email = customerProfileEmail.trim().toLowerCase();
    if (!name || name.length > 100 || !phone) {
      setErrorMessage("Enter your name and a valid Philippine mobile number.");
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrorMessage("Enter a valid contact email address or leave it blank.");
      return;
    }
    if (!await confirm({
      title: "Save changes?",
      message: "Update your profile?",
      confirmLabel: "Save changes",
      cancelLabel: "Review changes",
    })) return;

    setIsSavingCustomerProfile(true);
    setErrorMessage(null);
    setMessage(null);
    try {
      const currentAuthPhone = normalizePhilippinePhone(customerUser.phone ?? "");
      if (!currentAuthPhone || currentAuthPhone.international !== phone.international) {
        const { error } = await supabaseClient.auth.updateUser({ phone: phone.international });
        if (error) throw error;
        setPendingPhone(phone.local);
        setPendingProfileUpdate({
          displayName: name,
          contactNumber: phone.local,
          contactEmail: email,
          avatarFile: customerAvatarFile,
          removeAvatar: removeCustomerAvatar,
        });
        setVerificationCode("");
        setIsEditingCustomerAccount(false);
        setMode("verify-profile-phone");
        setMessage(`Verify your new mobile number ${phone.local} to save the profile change.`);
        return;
      }
      await saveCustomerProfile(name, phone.local, email, customerAvatarFile, removeCustomerAvatar);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to update your customer profile.");
    } finally {
      setIsSavingCustomerProfile(false);
    }
  }

  async function finishAccountSetup(
    user: { user_metadata?: Record<string, unknown>; phone?: string | null },
    acceptedPrivacyNotice = false,
    destination = "/",
  ) {
    const accountDetails = {
      displayName: displayName.trim() || user.user_metadata?.full_name,
      contactNumber: contactNumber.trim()
        || (typeof user.user_metadata?.contact_number === "string" ? user.user_metadata.contact_number : "")
        || normalizePhilippinePhone(user.phone ?? "")?.local,
      contactEmail: contactEmail.trim().toLowerCase()
        || (typeof user.user_metadata?.contact_email === "string" ? user.user_metadata.contact_email.trim().toLowerCase() : ""),
    };
    if (!acceptedPrivacyNotice) {
      let status: { privacyConsentRequired: boolean };
      try {
        status = await apiRequest<{ privacyConsentRequired: boolean }>("/api/customer/account");
      } catch (error) {
        setAccountPrivacyError(error instanceof Error ? error.message : "Unable to check your account privacy settings.");
        throw error;
      } finally {
        setAccountPrivacyChecking(false);
      }
      if (status.privacyConsentRequired) {
        const setupName = String(accountDetails.displayName ?? "");
        const setupPhone = String(accountDetails.contactNumber ?? "");
        const setupEmail = String(accountDetails.contactEmail ?? "");
        setPendingAccountSetup({
          displayName: setupName,
          contactNumber: setupPhone,
          contactEmail: setupEmail,
        });
        setDisplayName(setupName);
        setContactNumber(setupPhone);
        setContactEmail(setupEmail);
        setPrivacyConsentAccepted(false);
        setMode("privacy-consent");
        return;
      }
      navigate(destination);
      return;
    }

    await apiRequest("/api/customer/account", {
      method: "POST",
      body: JSON.stringify({
        ...accountDetails,
        privacyConsent: true,
        privacyNoticeVersion: CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION,
      }),
    });
    const { error: metadataError } = await supabaseClient.auth.updateUser({
      data: {
        ...user.user_metadata,
        account_role: "customer",
        full_name: accountDetails.displayName,
        contact_number: accountDetails.contactNumber,
        contact_email: accountDetails.contactEmail || null,
      },
    });
    if (metadataError) throw metadataError;
    setAccountPrivacyChecking(false);
    navigate(destination);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setMessage(null);
    setIsSubmitting(true);

    try {
      if (mode === "verify-signup" || mode === "verify-customer-phone" || mode === "verify-password" || mode === "verify-phone-link" || mode === "verify-profile-phone") {
        const phone = normalizePhilippinePhone(pendingPhone);
        if (!phone || !/^\d{6}$/.test(verificationCode)) {
          setErrorMessage("Enter the six-digit SMS verification code.");
          return;
        }
        const { data, error } = await supabaseClient.auth.verifyOtp({
          phone: phone.international,
          token: verificationCode,
          type: mode === "verify-phone-link" ? "phone_change" : "sms",
        });
        if (error) throw error;
        if (!data.user) throw new Error("The verification code was accepted, but no account session was returned.");

        if (mode === "verify-signup") {
          setPassword("");
          setConfirmPassword("");
          setMode("set-signup-password");
          setMessage("Number verified.");
        } else if (mode === "verify-customer-phone") {
          if (data.user.user_metadata?.account_role !== "customer") {
            await supabaseClient.auth.signOut();
            throw new Error("This number is not linked to a customer account. Use the staff login page if this is a staff account.");
          }
          setAccountPrivacyChecking(true);
          await finishAccountSetup(data.user);
        } else {
          if (mode === "verify-profile-phone") {
            if (!pendingProfileUpdate) throw new Error("Your profile changes expired. Please edit and submit them again.");
            await saveCustomerProfile(
              pendingProfileUpdate.displayName,
              pendingProfileUpdate.contactNumber,
              pendingProfileUpdate.contactEmail,
              pendingProfileUpdate.avatarFile,
              pendingProfileUpdate.removeAvatar,
            );
            setMode("login");
          } else {
            setMode("set-password");
            setPassword("");
            setConfirmPassword("");
            setMessage(mode === "verify-phone-link"
              ? "Your mobile number is verified and linked. Choose a new password."
              : "Your number is verified. Choose a new password.");
          }
        }
      } else if (mode === "set-signup-password") {
        if (!meetsCustomerPasswordRequirements(password)) {
          setErrorMessage("Use 8+ characters with a letter, number, and symbol.");
          return;
        }
        if (password !== confirmPassword) {
          setErrorMessage("Passwords do not match.");
          return;
        }
        const { data: updatedUser, error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        if (!updatedUser.user) throw new Error("Unable to set your password.");
        await finishAccountSetup(updatedUser.user, true, "/customer-account");
      } else if (mode === "set-password") {
        if (!meetsCustomerPasswordRequirements(password)) {
          setErrorMessage("Use 8+ characters with a letter, number, and symbol.");
          return;
        }
        if (password !== confirmPassword) {
          setErrorMessage("The passwords do not match.");
          return;
        }
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        await supabaseClient.auth.signOut();
        setMode("login");
        setPassword("");
        setConfirmPassword("");
        setPendingPhone("");
        setIdentifier("");
        setMessage("Password updated. Log in again.");
      } else if (mode === "privacy-consent") {
        if (!privacyConsentAccepted) {
          setErrorMessage("Review the privacy notice and check the box to continue.");
          return;
        }
        if (!meetsCustomerPasswordRequirements(password)) {
          setErrorMessage("Use 8+ characters with a letter, number, and symbol.");
          return;
        }
        if (password !== confirmPassword) {
          setErrorMessage("Passwords do not match.");
          return;
        }
        const name = displayName.trim() || pendingAccountSetup?.displayName.trim() || "";
        const phone = normalizePhilippinePhone(contactNumber || pendingAccountSetup?.contactNumber || "");
        const email = contactEmail.trim().toLowerCase();
        if (!name || !phone) {
          setErrorMessage("Enter your name and a valid Philippine mobile number to finish setting up your account.");
          return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setErrorMessage("Enter a valid email address or leave it blank.");
          return;
        }
        const { error: passwordError } = await supabaseClient.auth.updateUser({ password });
        if (passwordError) throw passwordError;
        await apiRequest("/api/customer/account", {
          method: "POST",
          body: JSON.stringify({
            displayName: name,
            contactNumber: phone.local,
            privacyConsent: true,
            privacyNoticeVersion: CUSTOMER_ACCOUNT_PRIVACY_NOTICE_VERSION,
          }),
        });
        const { error } = await supabaseClient.auth.updateUser({
          data: {
            ...user?.user_metadata,
            account_role: "customer",
            full_name: name,
            contact_number: phone.local,
            contact_email: email || null,
          },
        });
        if (error) throw error;
        navigate("/customer-account");
      } else if (mode === "register") {
        const phone = normalizePhilippinePhone(contactNumber);
        const email = contactEmail.trim().toLowerCase();
        if (!displayName.trim() || !phone) {
          setErrorMessage("Enter your name and a valid Philippine mobile number.");
          return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setErrorMessage("Enter a valid email address or leave it blank.");
          return;
        }
        if (!privacyConsentAccepted) {
          setErrorMessage("Review and accept the customer-account privacy notice before continuing.");
          return;
        }
        const { error } = await supabaseClient.auth.signInWithOtp({
          phone: phone.international,
          options: {
            shouldCreateUser: true,
            data: {
              account_role: "customer",
              full_name: displayName.trim(),
              contact_number: phone.local,
              contact_email: email || null,
            },
          },
        });
        if (error) throw error;
        setPendingPhone(phone.local);
        setPendingAccountSetup({
          displayName: displayName.trim(),
          contactNumber: phone.local,
          contactEmail: email,
        });
        setVerificationCode("");
        setPassword("");
        setConfirmPassword("");
        setMode("verify-signup");
        setMessage(`Code sent to ${phone.local}.`);
      } else {
        const loginPhone = normalizePhilippinePhone(identifier);
        if (!loginPhone) {
          setErrorMessage("Enter a valid Philippine mobile number.");
          return;
        }
        const { session } = await apiRequest<{ session: Session }>("/api/customer/login", {
          method: "POST",
          body: JSON.stringify({
            identifier: loginPhone.international,
            password,
          }),
        });
        const { data, error } = await supabaseClient.auth.setSession(session);
        if (error) throw error;
        if (!data.user) throw new Error("Unable to log in.");
        setAccountPrivacyChecking(true);
        await finishAccountSetup(data.user);
      }
    } catch (error) {
      const errorText = error instanceof Error ? error.message : "Unable to process your account.";
      if (error instanceof ApiError && (error.status === 0 || error.status === 429 || error.status >= 500)) {
        notify("error", errorText);
      } else {
        setErrorMessage(errorText);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  function beginCustomerProfileEdit() {
    setCustomerProfileName(customerName);
    setCustomerProfilePhone(customerPhone);
    setCustomerProfileEmail(customerContactEmail);
    setCustomerAvatarFile(null);
    setCustomerAvatarPreview(customerAvatarUrl);
    setRemoveCustomerAvatar(false);
    setErrorMessage(null);
    setMessage(null);
    setShowCustomerPhotoActions(false);
    setIsEditingCustomerAccount(true);
  }

  function cancelCustomerProfileEdit() {
    setCustomerProfileName(customerName);
    setCustomerProfilePhone(customerPhone);
    setCustomerProfileEmail(customerContactEmail);
    setCustomerAvatarFile(null);
    setCustomerAvatarPreview(customerAvatarUrl);
    setRemoveCustomerAvatar(false);
    setErrorMessage(null);
    setIsEditingCustomerAccount(false);
  }

  function handleCustomerPhotoChange(file: File) {
    chooseCustomerAvatar(file);
    setErrorMessage(null);
    setMessage(null);
    setIsEditingCustomerAccount(true);
  }

  function removeCustomerPhoto() {
    setCustomerAvatarFile(null);
    setCustomerAvatarPreview("");
    setRemoveCustomerAvatar(true);
    setErrorMessage(null);
    setMessage(null);
    setIsEditingCustomerAccount(true);
  }

  return (
    <>
    <main className={`customer-gradient-page flex justify-center text-ink ${
      customerUser && mode === "login"
        ? "account-profile-shell h-dvh min-h-0 items-start overflow-y-auto overscroll-contain px-2 py-2 sm:px-4 sm:py-3"
        : "customer-auth-mobile min-h-screen items-center px-4 py-6 sm:items-center sm:px-4 sm:py-3"
    }`}>
      <section className={`min-w-0 w-full ${
        customerUser && mode === "login"
          ? "max-w-3xl"
          : "max-w-[380px] overflow-hidden rounded-none border-0 bg-[var(--portal-theme-surface)] shadow-none sm:rounded-[1.5rem] sm:border sm:border-[var(--portal-theme-border)] sm:shadow-[0_18px_50px_rgba(199,99,137,0.12)]"
      }`}>
        {customerUser && mode === "login" && !isEditingCustomerAccount && (
        <header className="mb-3 sm:mb-4">
          <h1 className="font-display text-xl font-semibold text-[var(--app-ink)]">Customer Dashboard</h1>
        </header>
        )}
        {authLoading && !customerUser && (
        <div role="status" aria-label="Loading your account" className="mt-6 animate-pulse space-y-3">
          <div className="h-6 w-1/2 rounded bg-[var(--app-surface-soft)]" />
          <div className="h-11 rounded-xl bg-[var(--app-surface-soft)]" />
          <div className="h-11 rounded-xl bg-[var(--app-surface-soft)]" />
        </div>
        )}
        {customerUser && mode === "login" && accountPrivacyChecking ? (
        <div role="status" aria-label="Checking account privacy settings" className="mt-6 animate-pulse space-y-3">
          <div className="h-6 w-2/3 rounded bg-[var(--app-surface-soft)]" />
          <div className="h-16 rounded-xl bg-[var(--app-surface-soft)]" />
        </div>
        ) : customerUser && mode === "login" && accountPrivacyError ? (
          <p role="alert" className="dashboard-error-message mt-6">
            {accountPrivacyError} Refresh the page to retry before viewing your account.
          </p>
        ) : customerUser && mode === "login" ? (
          <>
            <section aria-labelledby="customer-account-title" className="overflow-hidden rounded-2xl border border-ink/10 bg-white shadow-[0_18px_50px_rgba(30,35,30,0.1)]">
              <div className="relative h-24 bg-gradient-to-r from-[var(--portal-theme-soft)] via-[var(--portal-theme-canvas)] to-[var(--portal-theme-soft)] sm:h-32">
                {isEditingCustomerAccount ? (
                  <div className="absolute inset-x-3 top-2 z-10 flex items-center justify-between sm:inset-x-5 sm:top-3">
                    <button
                      type="button"
                      aria-label="Cancel profile changes"
                      title="Cancel"
                      onClick={cancelCustomerProfileEdit}
                      disabled={isSavingCustomerProfile}
                      className="ui-action-danger flex h-10 w-10 items-center justify-center rounded-full bg-white/90 shadow-sm disabled:opacity-50"
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                    <span className="rounded-full bg-white/80 px-3 py-1 text-sm font-semibold text-ink">Edit account</span>
                    <button
                      type="submit"
                      form="customer-account-edit-form"
                      aria-label="Save profile changes"
                      title="Save"
                      disabled={isSavingCustomerProfile || !hasCustomerProfileChanges}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-accent)] text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Check size={18} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <BackButton
                    to="/"
                    label="Back to queue"
                    className="absolute left-3 top-2 z-10 text-ink hover:text-sage-deep sm:left-5 sm:top-3"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setShowCustomerPhotoActions(true)}
                  aria-label="Open profile photo options"
                  className="group absolute bottom-0 left-4 z-10 flex h-[4.5rem] w-[4.5rem] translate-y-1/2 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-[var(--portal-theme-soft)] text-[var(--portal-theme-primary)] shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sage-deep sm:left-7 sm:h-20 sm:w-20"
                >
                  {displayCustomerAvatarUrl
                    ? <img src={displayCustomerAvatarUrl} alt="" className="h-full w-full object-cover" />
                    : <UserRound size={36} strokeWidth={1.6} aria-hidden="true" />}
                  <span className="absolute inset-0 flex items-end justify-end bg-ink/20 p-1.5 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink/65">
                      <Pencil size={13} aria-hidden="true" />
                    </span>
                  </span>
                </button>
              </div>
              <div className="px-4 pb-4 pt-12 sm:px-7 sm:pb-6 sm:pt-14">
                {!isEditingCustomerAccount && (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <h2 id="customer-account-title" className="break-words font-display text-2xl font-semibold leading-tight sm:text-3xl">{customerProfileName || customerName}</h2>
                      <p className="mt-1 break-all text-sm text-ink/55">{customerContactEmail || "Customer account"}</p>
                      <span className="mt-3 inline-flex w-fit rounded-full bg-[var(--app-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--app-accent)]">Customer</span>
                      <button
                        type="button"
                        onClick={beginCustomerProfileEdit}
                        className="mt-3 flex min-h-10 items-center gap-1.5 rounded-lg border border-mist px-3 text-xs font-semibold text-ink/75 transition hover:bg-[var(--app-accent-soft)] hover:text-[var(--app-accent)]"
                      >
                        <Pencil size={14} aria-hidden="true" />
                        Edit profile
                      </button>
                    </div>
                  </div>
                )}
                {errorMessage && <p role="alert" className="dashboard-error-message mt-3">{errorMessage}</p>}
                {message && <p role="status" className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{message}</p>}
                {isEditingCustomerAccount ? (
                  <form id="customer-account-edit-form" onSubmit={(event) => void handleSaveCustomerProfile(event)} className="space-y-3">
                    <label className="block text-xs font-semibold text-ink/70">
                      Full name
                      <input required maxLength={100} value={customerProfileName} onChange={(event) => setCustomerProfileName(event.target.value)} className="dashboard-filter-control mt-1.5 w-full text-sm" />
                    </label>
                    <label className="block text-xs font-semibold text-ink/70">
                      Email <span className="font-normal text-ink/50">Optional</span>
                      <input type="email" maxLength={254} value={customerProfileEmail} onChange={(event) => setCustomerProfileEmail(event.target.value)} className="dashboard-filter-control mt-1.5 w-full text-sm" />
                    </label>
                    <label className="block text-xs font-semibold text-ink/70">
                      Mobile number
                      <PhilippinePhoneInput required value={customerProfilePhone} onChange={setCustomerProfilePhone} className="mt-1.5" />
                      <span className="mt-1 block font-normal text-ink/55">A new number must be verified by SMS.</span>
                    </label>
                  </form>
                ) : (
                  <>
                    {activeQueueTicketLoading ? (
                      <div role="status" className="mt-4 animate-pulse rounded-xl border border-mist bg-[var(--app-surface-soft)] p-4 text-sm text-ink/60">
                        Loading your active queue ticket…
                      </div>
                    ) : activeQueueTicketError ? (
                      <p role="alert" className="dashboard-error-message mt-4">Your queue ticket is temporarily unavailable. Refresh to try again.</p>
                    ) : activeQueueTicket ? (
                      <Link
                        to={`/queue-ticket/${activeQueueTicket.id}`}
                        aria-label={`View ticket ${activeQueueTicket.ticket_number} status`}
                        className="mt-4 flex min-h-24 items-center justify-between gap-4 rounded-2xl border border-[var(--app-border)] bg-[var(--app-accent)] p-4 text-[var(--app-on-primary)] shadow-sm transition hover:opacity-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:px-5"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
                            <TicketCheck size={24} aria-hidden="true" />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-xs font-semibold uppercase tracking-wide opacity-80">Your active queue ticket</span>
                            <span className="mt-1 block truncate text-lg font-bold">Ticket {activeQueueTicket.ticket_number}</span>
                            <span className="mt-0.5 block text-sm opacity-85">
                              {activeQueueTicket.status === "waiting"
                                ? activeQueueTicket.position
                                  ? `Waiting · position ${activeQueueTicket.position}`
                                  : "Waiting in the queue"
                                : "Your service is in progress"}
                            </span>
                          </span>
                        </span>
                        <ArrowRight size={20} className="shrink-0" aria-hidden="true" />
                      </Link>
                    ) : (
                      <Link
                        to="/join-queue"
                        className="mt-4 flex min-h-20 items-center justify-between gap-4 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-soft)] p-4 text-[var(--app-ink)] transition hover:bg-[var(--app-accent-soft)]"
                      >
                        <span>
                          <span className="block text-sm font-semibold">No active queue ticket</span>
                          <span className="mt-1 block text-sm text-[var(--app-ink-muted)]">Join the queue and your ticket will appear here.</span>
                        </span>
                        <ArrowRight size={20} className="shrink-0" aria-hidden="true" />
                      </Link>
                    )}
                    <h2 className="mt-5 border-t border-mist pt-4 font-display text-lg font-semibold">My details</h2>
                    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                      <div className="min-w-0 rounded-xl border border-mist bg-[var(--app-canvas)] px-3 py-3">
                        <dt className="text-[11px] text-ink/60">Name</dt>
                        <dd className="mt-0.5 break-words font-medium">{customerProfileName || customerName}</dd>
                      </div>
                      <div className="min-w-0 rounded-xl border border-mist bg-[var(--app-canvas)] px-3 py-3">
                        <dt className="text-[11px] text-ink/60">Email</dt>
                        <dd className="mt-0.5 break-all font-medium">{customerContactEmail || "Not provided"}</dd>
                      </div>
                      <div className="min-w-0 rounded-xl border border-mist bg-[var(--app-canvas)] px-3 py-3 sm:col-span-2 lg:col-span-1">
                        <dt className="text-[11px] text-ink/60">Mobile number</dt>
                        <dd className="mt-0.5 break-words font-medium">{customerProfilePhone || customerPhone}</dd>
                      </div>
                    </dl>
                    <section aria-labelledby="customer-system-settings-title" className="mt-4 border-t border-mist pt-4">
                      <h2 id="customer-system-settings-title" className="font-display text-lg font-semibold">System settings</h2>
                      <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-mist bg-[var(--app-canvas)] px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">Promotional SMS</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-ink/60">
                            {promotionalSmsLoading
                              ? "Loading your preference…"
                              : "Receive salon offers and return reminders by text."}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="Receive promotional text messages"
                          aria-checked={promotionalSmsOptIn}
                          disabled={promotionalSmsLoading || promotionalSmsSaving || customerPhone === "Not provided"}
                          onClick={() => void updatePromotionalSmsPreference(!promotionalSmsOptIn)}
                          className="inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-7 w-12 items-center rounded-full border px-[3px] ${
                              promotionalSmsOptIn
                                ? "border-[color-mix(in_srgb,var(--app-accent)_74%,var(--app-surface))] bg-[color-mix(in_srgb,var(--app-accent)_74%,var(--app-surface))]"
                                : "border-[color-mix(in_srgb,var(--app-ink)_45%,var(--app-border))] bg-[var(--app-surface)]"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full transition ${
                                promotionalSmsOptIn
                                  ? "translate-x-6 bg-[var(--app-surface)]"
                                  : "translate-x-0 bg-[var(--app-ink-muted)]"
                              }`}
                            />
                          </span>
                        </button>
                      </div>
                      {promotionalSmsError && <p role="alert" className="mt-2 text-xs text-[var(--app-danger)]">{promotionalSmsError}</p>}
                      <button
                        type="button"
                        onClick={() => void beginPasswordChange()}
                        disabled={isSendingCode || customerPhone === "Not provided"}
                        className="mt-2 inline-flex min-h-10 w-full items-center justify-between rounded-lg border border-mist bg-[var(--app-canvas)] px-3 text-sm font-semibold text-sage-deep transition hover:bg-sage-light disabled:opacity-50"
                      >
                        {isSendingCode ? "Sending verification code…" : "Change password"}
                        <span aria-hidden="true">›</span>
                      </button>
                    </section>
                  </>
                )}
                {!isEditingCustomerAccount && (
                  <button
                    type="button"
                    onClick={() => setShowLogoutConfirmation(true)}
                    className="portal-account-signout mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border bg-[var(--app-surface)] px-3 text-sm font-semibold transition"
                  >
                    <LogOut size={15} aria-hidden="true" />
                    Log out
                  </button>
                )}
              </div>
              {mode === "login" && (
                <p className="mt-1 text-sm text-ink/55">Log in to your customer account</p>
              )}
            </section>
            {showCustomerPhotoActions && (
              <ProfilePhotoActions
                photoUrl={displayCustomerAvatarUrl}
                onChangePhoto={handleCustomerPhotoChange}
                onRemovePhoto={removeCustomerPhoto}
                onClose={() => setShowCustomerPhotoActions(false)}
                variant="dialog"
              />
            )}
          </>
        ) : customerUser && isPhoneAuthMode ? (
          <p role="status" className="mt-6 text-sm text-ink/60">Checking your account…</p>
        ) : !customerUser && !authLoading && isPhoneAuthMode ? (
          <>
            <CustomerAuthIllustration className="h-[25svh] min-h-[180px] max-h-[250px] sm:h-auto sm:min-h-[165px]" />
            <div className="customer-account-auth-panel relative -mt-5 rounded-t-[24px] bg-white px-4 pb-4 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
              {mode === "phone-entry" ? (
                <>
                  <h1 className="customer-account-auth-step-title font-display text-xl font-semibold text-[var(--salon-brand-strong,var(--portal-theme-strong))]">
                    {phoneOnly ? "Create your customer account" : "Log in with SMS code"}
                  </h1>
                  <p className="mt-1.5 text-xs leading-5 text-ink/60">
                    {phoneOnly
                      ? "Verify your number to set up your customer account."
                      : "Enter your mobile number to receive an SMS verification code."}
                  </p>
                  {message && <p role="status" className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{message}</p>}
                  {errorMessage && <p role="alert" className="dashboard-error-message mt-3">{errorMessage}</p>}
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void sendCustomerCode();
                    }}
                    className="customer-account-auth-form mt-3 space-y-3"
                  >
                    <label htmlFor="customer-login-phone" className="block text-xs font-semibold text-ink/80">
                      Mobile number
                      <PhilippinePhoneInput
                        id="customer-login-phone"
                        required
                        value={contactNumber}
                        onChange={setContactNumber}
                        className="mt-1.5"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={isSendingCode}
                      className="customer-account-auth-submit min-h-12 w-full rounded-xl px-4 text-sm font-bold transition disabled:cursor-wait disabled:opacity-60"
                    >
                      {isSendingCode ? (
                        <>
                          <LoaderCircle aria-hidden="true" size={15} className="animate-spin" />
                          Sending your code…
                        </>
                      ) : phoneOnly ? "Send verification code" : "Continue with SMS code"}
                    </button>
                  </form>
                  {!phoneOnly && (
                    <div className="mt-4 space-y-2 border-t border-mist pt-3">
                      <button
                        type="button"
                        onClick={() => { setMode("login"); setErrorMessage(null); setMessage(null); }}
                        className="min-h-11 w-full rounded-xl border border-mist px-3 text-sm font-semibold text-ink/75 transition hover:bg-[var(--app-canvas)]"
                      >
                        Already have an account? Log in with password
                      </button>
                    </div>
                  )}
                  {phoneOnly && (
                    <div className="mt-4 text-center text-xs text-ink/60">
                      <p>
                        Already have an account?{" "}
                        <Link to="/customer-account" className="font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2">
                          Log in
                        </Link>
                      </p>
                      <GuestQueueOption />
                    </div>
                  )}
                  {!phoneOnly && (
                    <GuestQueueOption />
                  )}
                </>
              ) : (
                <>
                  <div className="flex min-h-11 items-center justify-between gap-2">
                    <h1 className="customer-account-auth-compact-title font-display text-sm font-semibold text-[var(--salon-brand-strong,var(--portal-theme-strong))]">Verify your number</h1>
                    <button
                      type="button"
                      onClick={() => void handleCancelVerification()}
                      className="min-h-9 rounded-lg px-3 text-xs font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] hover:bg-[var(--salon-brand-soft,var(--portal-theme-soft))]"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="-mx-4 mt-3 bg-[var(--salon-brand-soft,var(--portal-theme-soft))] px-4 pb-4 pt-4 sm:-mx-5 sm:px-5">
                    <p className="text-[11px] leading-5 text-ink/70">Code sent to <strong className="font-semibold text-ink">{pendingPhoneDisplay}</strong>.</p>
                    {errorMessage && <p role="alert" className="dashboard-error-message mt-3">{errorMessage}</p>}
                    <form onSubmit={(event) => void handleSubmit(event)} className="customer-account-auth-form mt-3">
                      <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Six-digit verification code">
                        {Array.from({ length: 6 }, (_, index) => (
                          <input
                            key={index}
                            ref={(element) => { verificationInputRefs.current[index] = element; }}
                            required
                            type="text"
                            inputMode="numeric"
                            autoComplete={index === 0 ? "one-time-code" : "off"}
                            autoFocus={index === 0}
                            pattern="[0-9]"
                            maxLength={6}
                            value={verificationCode[index] ?? ""}
                            aria-label={`Digit ${index + 1} of 6`}
                            onChange={(event) => {
                              const digits = event.target.value.replace(/\D/g, "");
                              if (digits.length > 1) {
                                const pastedCode = digits.slice(0, 6);
                                setVerificationCode(pastedCode);
                                verificationInputRefs.current[Math.min(pastedCode.length, 5)]?.focus();
                                return;
                              }
                              const nextCode = Array.from({ length: 6 }, (_, digitIndex) =>
                                digitIndex === index ? digits : verificationCode[digitIndex] ?? ""
                              ).join("");
                              setVerificationCode(nextCode);
                              if (digits && index < 5) verificationInputRefs.current[index + 1]?.focus();
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Backspace" && !verificationCode[index] && index > 0) {
                                verificationInputRefs.current[index - 1]?.focus();
                              } else if (event.key === "ArrowLeft" && index > 0) {
                                verificationInputRefs.current[index - 1]?.focus();
                              } else if (event.key === "ArrowRight" && index < 5) {
                                verificationInputRefs.current[index + 1]?.focus();
                              }
                            }}
                            className="h-10 min-w-0 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] text-center text-base font-semibold text-ink outline-none transition focus:border-[var(--app-accent)] focus:ring-2 focus:ring-[var(--app-accent)]/15"
                          />
                        ))}
                      </div>
                      <p className="mt-3 text-center text-[9px] text-ink/55">
                        Didn’t get it?{" "}
                        {resendSeconds > 0 ? (
                          <span>Resend in 0:{String(resendSeconds).padStart(2, "0")}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleResendCode()}
                            disabled={isSendingCode}
                            className="font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2 disabled:opacity-50"
                          >
                            {isSendingCode ? "Sending…" : "Resend code"}
                          </button>
                        )}
                      </p>
                      <button
                        type="submit"
                        disabled={isSubmitting || verificationCode.length !== 6}
                        className="customer-account-auth-submit mt-2 min-h-10 w-full rounded-lg px-3 text-[10px] font-bold transition disabled:cursor-not-allowed disabled:opacity-70"
                      >
                        {isSubmitting ? "Verifying…" : verificationCode.length === 6 ? "Verify code" : "Enter all 6 digits"}
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>
          </>
        ) : !isPhoneAuthMode && (!authLoading || mode !== "login") ? (
          <div className="flex flex-col">
            {mode === "login" && (
              <CustomerAuthIllustration className="h-[130px] sm:h-[145px]" />
            )}
            <div className={`customer-account-auth-panel relative bg-[var(--portal-theme-surface)] ${
              mode === "login"
                ? "-mt-4 rounded-t-[22px] px-5 pb-8 pt-4 sm:px-6 sm:pb-8 sm:pt-4"
                : "px-5 pb-5 pt-5 sm:px-6 sm:pb-6 sm:pt-6"
            }`}>
        <div>
          {(mode === "login" || mode === "register") ? (
            <div className="flex min-h-10 items-center justify-between gap-3">
              <h1 className={`customer-account-auth-title font-display font-semibold ${mode === "register" ? "customer-account-auth-register-title" : ""}`}>
                {mode === "register" ? "Create your account" : "Welcome back"}
              </h1>
              {mode === "register" && (
                <button
                  type="button"
                  onClick={() => { setMode("login"); setPrivacyConsentAccepted(false); setErrorMessage(null); setMessage(null); }}
                  className="text-xs font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2"
                >
                  Log in
                </button>
              )}
            </div>
          ) : (
            <div className="flex min-h-10 items-center justify-between gap-3">
              <div className="min-w-0">
                <h1 className="customer-account-auth-step-title font-display text-xl font-semibold leading-tight">
                  {mode === "verify-signup" ? "Verify your mobile number"
                    : mode === "verify-password" ? "Confirm it’s you"
                      : mode === "set-password" ? "Set a new password"
                        : mode === "set-signup-password" ? "Create a password"
                        : "Finish setting up your account"}
                </h1>
              </div>
              {isVerificationMode && (
                <button
                  type="button"
                  onClick={() => void handleCancelVerification()}
                  className="form-cancel-action min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold"
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
        {mode === "login" && (
          <p className="mt-1 text-[11px] text-[var(--salon-brand-primary,var(--portal-theme-primary))]">
            Log in to your customer account
          </p>
        )}
        {message && <p role="status" className="mt-4 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">{message}</p>}
        {errorMessage && <p role="alert" className="dashboard-error-message mt-4">{errorMessage}</p>}
        <form onSubmit={(event) => void handleSubmit(event)} className={`customer-account-auth-form ${mode === "login" ? "customer-login-form " : ""}mt-3 ${mode === "login" ? "space-y-1" : "space-y-2"}`}>
          {mode === "privacy-consent" && (
            <>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                Full name
                <input
                  required
                  maxLength={100}
                  autoComplete="name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-mist bg-white px-3 py-2.5 text-sm font-normal normal-case tracking-normal"
                />
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                Philippine mobile number
                <PhilippinePhoneInput required value={contactNumber} onChange={setContactNumber} className="mt-1.5" />
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                Email <span className="font-normal normal-case tracking-normal text-ink/50">Optional</span>
                <input type="email" autoComplete="email" maxLength={254} value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-mist bg-white px-3 py-2.5 text-sm font-normal normal-case tracking-normal" />
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                Create password
                <span className="relative mt-1.5 block">
                  <input required type={showPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-lg border border-mist bg-white px-3 py-2.5 pr-12 text-sm font-normal normal-case tracking-normal" />
                  <PasswordVisibilityButton visible={showPassword} onToggle={() => setShowPassword((visible) => !visible)} />
                </span>
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
                Confirm password
                <span className="relative mt-1.5 block">
                  <input required type={showConfirmPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="w-full rounded-lg border border-mist bg-white px-3 py-2.5 pr-12 text-sm font-normal normal-case tracking-normal" />
                  <PasswordVisibilityButton visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((visible) => !visible)} />
                </span>
              </label>
            </>
          )}
          {mode === "register" && (
            <>
              <label className="block text-[11px] font-semibold text-ink/80">
                Full name
                <input required maxLength={100} autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-mist bg-white px-3 py-2.5 text-[13px] font-normal normal-case tracking-normal" />
              </label>
              <label className="block text-[11px] font-semibold text-ink/80">
                Email <span className="font-normal text-ink/50">Optional</span>
                <input type="email" autoComplete="email" maxLength={254} value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-mist bg-white px-3 py-2.5 text-[13px] font-normal normal-case tracking-normal" />
              </label>
              <label className="block text-xs font-semibold text-ink/80">
                Philippine mobile number
                <PhilippinePhoneInput required value={contactNumber} onChange={setContactNumber} className="mt-1.5" />
              </label>
            </>
          )}
          {mode === "login" && <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
            Mobile number
            <PhilippinePhoneInput required value={identifier} onChange={setIdentifier} autoComplete="tel-national" className="mt-1.5" />
          </label>}
          {(mode === "login" || mode === "set-password" || mode === "set-signup-password") && (
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-ink/70">
              {mode === "login" ? "Password" : mode === "set-signup-password" ? "Create password" : "New password"}
              <span className="relative mt-1.5 block">
                <input required type={showPassword ? "text" : "password"} minLength={8} placeholder={mode === "login" ? "Enter your password" : undefined} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} className={`${mode === "login" ? "h-10" : "h-12"} w-full rounded-lg border border-mist bg-white px-3 pr-12 text-[13px] font-normal normal-case tracking-normal placeholder:text-ink/40`} />
                <PasswordVisibilityButton visible={showPassword} onToggle={() => setShowPassword((visible) => !visible)} />
              </span>
              {(mode === "set-password" || mode === "set-signup-password") && (
                <span className="mt-1 block text-[10px] font-normal normal-case leading-4 tracking-normal text-ink/55">
                  8+ characters with a letter, number, and symbol.
                </span>
              )}
            </label>
          )}
          {mode === "login" && (
            <button
              type="button"
              onClick={() => void sendPasswordVerification(identifier)}
              disabled={isSendingCode || !identifier.trim()}
              className="!min-h-0 !mb-3 h-4 w-full py-0 text-right text-xs font-semibold leading-4 text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSendingCode ? "Sending code…" : "Forgot password?"}
            </button>
          )}
          {(mode === "set-password" || mode === "set-signup-password") && <label className="block text-sm font-medium">
            Confirm password
            <span className="relative mt-1.5 block">
              <input required type={showConfirmPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="w-full rounded-lg border border-mist px-3 py-2.5 pr-12 text-base" />
              <PasswordVisibilityButton visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((visible) => !visible)} />
            </span>
          </label>}
          {(mode === "verify-signup" || mode === "verify-password" || mode === "verify-phone-link" || mode === "verify-profile-phone") && (
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium text-ink/75">SMS verification code</legend>
              <div className="mt-2 grid grid-cols-6 gap-2" role="group" aria-label="Six-digit verification code">
                {Array.from({ length: 6 }, (_, index) => (
                  <input
                    key={index}
                    ref={(element) => { verificationInputRefs.current[index] = element; }}
                    required
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    autoFocus={index === 0}
                    pattern="[0-9]"
                    maxLength={6}
                    value={verificationCode[index] ?? ""}
                    aria-label={`Digit ${index + 1} of 6`}
                    onChange={(event) => {
                      const digits = event.target.value.replace(/\D/g, "");
                      if (digits.length > 1) {
                        const pastedCode = digits.slice(0, 6);
                        setVerificationCode(pastedCode);
                        verificationInputRefs.current[Math.min(pastedCode.length, 5)]?.focus();
                        return;
                      }
                      const nextCode = Array.from({ length: 6 }, (_, digitIndex) =>
                        digitIndex === index ? digits : verificationCode[digitIndex] ?? ""
                      ).join("");
                      setVerificationCode(nextCode);
                      if (digits && index < 5) verificationInputRefs.current[index + 1]?.focus();
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Backspace" && !verificationCode[index] && index > 0) {
                        verificationInputRefs.current[index - 1]?.focus();
                      } else if (event.key === "ArrowLeft" && index > 0) {
                        verificationInputRefs.current[index - 1]?.focus();
                      } else if (event.key === "ArrowRight" && index < 5) {
                        verificationInputRefs.current[index + 1]?.focus();
                      }
                    }}
                    className="h-12 min-w-0 rounded-lg border border-ink/15 bg-white text-center text-xl font-medium text-ink outline-none transition focus:border-ink/40 focus:ring-2 focus:ring-ink/10"
                  />
                ))}
              </div>
              <p className="mt-2 text-xs font-normal text-ink/55">
                Code sent to {pendingPhone}.
              </p>
            </fieldset>
          )}
          {(mode === "verify-signup" || mode === "verify-password" || mode === "verify-phone-link" || mode === "verify-profile-phone") && (
            <button
              type="button"
              onClick={() => void handleResendCode()}
              disabled={isSendingCode}
              className="w-full py-2 text-sm font-medium text-ink/65 underline decoration-ink/20 underline-offset-4 transition-colors hover:text-ink disabled:opacity-50"
            >
              {isSendingCode ? "Sending code…" : "Resend SMS code"}
            </button>
          )}
          {(mode === "register" || mode === "privacy-consent") && (
            <section aria-labelledby="account-privacy-heading" className="rounded-xl border border-[var(--app-border)] bg-[var(--app-canvas)] p-3">
              <div className="flex items-center gap-2">
                <ShieldCheck aria-hidden="true" size={15} className="shrink-0 text-success" />
                <h2 id="account-privacy-heading" className="text-[11px] font-semibold uppercase tracking-wide">Privacy notice</h2>
                <span className="ml-auto shrink-0 text-[9px] text-ink/45">RA 10173</span>
              </div>
              <p className="mt-1 text-xs leading-5 text-ink/65">
                We use your details to manage your account and salon visits.
              </p>
              <details className="mt-2 text-xs text-ink/70">
                <summary className="cursor-pointer font-semibold text-ink">Learn more</summary>
                <p className="mt-1 leading-4">
                  Your name, mobile number, and visit history are used for account security and salon services. We limit access to authorized staff and do not use your details for promotional messages.
                </p>
              </details>
              {(mode === "register" || mode === "privacy-consent") && (
                <label className="mt-3 flex cursor-pointer items-center gap-2 border-t border-mist pt-3 text-xs leading-5 text-ink/70">
                  <input
                    required
                    type="checkbox"
                    checked={privacyConsentAccepted}
                    onChange={(event) => setPrivacyConsentAccepted(event.target.checked)}
                    className="size-4 accent-sage-deep"
                  />
                  <span>I agree to the privacy notice.</span>
                </label>
              )}
            </section>
          )}
          <button type="submit" disabled={isSubmitting} className={`dashboard-primary-action customer-account-auth-submit flex ${mode === "login"
            ? "min-h-10 rounded-lg"
            : "min-h-12 rounded-xl"} w-full items-center justify-center gap-2 px-4 py-3 text-sm font-semibold disabled:cursor-wait disabled:opacity-50`}>
            {isSubmitting ? (
              <>
                <LoaderCircle aria-hidden="true" size={15} className="animate-spin" />
                {mode === "register" ? "Sending verification code…"
                  : mode === "verify-signup" || mode === "verify-password" || mode === "verify-phone-link" || mode === "verify-profile-phone" ? "Verifying…"
                    : mode === "set-signup-password" || mode === "privacy-consent" ? "Finishing account setup…"
                      : "Please wait…"}
              </>
            ) : mode === "register" ? "Send SMS verification code"
              : mode === "verify-signup" ? "Verify number"
                : mode === "verify-password" || mode === "verify-phone-link" || mode === "verify-profile-phone" ? "Verify code"
                  : mode === "set-signup-password" ? "Create account"
                  : mode === "set-password" ? "Update password"
                    : mode === "privacy-consent" ? "Accept and continue"
                    : "Log in"}
            {mode === "register" && <ArrowRight aria-hidden="true" size={15} />}
          </button>
        </form>

        {mode === "login" && (
          <div className="mt-5 text-center text-xs text-ink/60">
            <p>
              Don&apos;t have an account?{" "}
              <Link to="/customer-signup" className="font-semibold text-[var(--salon-brand-primary,var(--portal-theme-primary))] underline underline-offset-2">
                Create an account.
              </Link>
            </p>
            <GuestQueueOption />
          </div>
        )}
        {mode === "register" && (
          <GuestQueueOption />
        )}

            </div>
          </div>
        ) : null}
        {customerUser && mode === "login" && !isEditingCustomerAccount && (
          <section aria-labelledby="transaction-history-title" className="mt-4 rounded-2xl border border-mist bg-white p-4 shadow-sm sm:p-6">
            <h2 id="transaction-history-title" className="font-display text-lg font-semibold">Past visits</h2>
            {transactionsLoading ? (
              <div role="status" aria-label="Loading your service history" className="mt-3 animate-pulse space-y-3">
                {Array.from({ length: 2 }, (_, index) => (
                  <div key={index} aria-hidden="true" className="rounded-xl border border-mist p-3">
                    <div className="h-4 w-1/2 rounded bg-[var(--app-surface-soft)]" />
                    <div className="mt-2 h-3 w-2/3 rounded bg-[var(--app-surface-soft)]" />
                  </div>
                ))}
              </div>
            ) : transactions.length > 0 ? (
              <ul className="mt-3 space-y-3">
                {transactions.map((transaction) => (
                  <li key={transaction.id} className="rounded-xl border border-mist bg-white p-3 text-sm shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{transaction.ticket_number ? `Ticket ${transaction.ticket_number}` : "Salon visit"}</p>
                        <p className="mt-1 text-xs text-ink/60">{new Date(transaction.created_at).toLocaleString()}</p>
                        <p className="mt-1 break-words text-xs text-ink/70">
                          {transaction.pos_transaction_items.map((item) => `${item.service_name} × ${item.quantity}`).join(", ")}
                        </p>
                      </div>
                      <p className="shrink-0 font-semibold">₱{Number(transaction.total_amount).toFixed(2)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 rounded-xl border border-mist bg-white/80 p-4 text-sm text-ink/60">
                No service history is available yet.
              </p>
            )}
          </section>
        )}
      </section>
    </main>
    {customerUser && showLogoutConfirmation && (
      <LogoutConfirmationDialog
        onCancel={() => setShowLogoutConfirmation(false)}
        onConfirm={handleCustomerLogout}
      />
    )}
    </>
  );
}

export function CustomerSignupPage() {
  return <CustomerAccountPage initialMode="phone-entry" phoneOnly />;
}
