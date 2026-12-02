import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/shared/context/useAuth";
import { useSalonBranding, DEFAULT_SALON_LOGO_SRC } from "@/shared/context/SalonBrandingContext";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import { PasswordVisibilityButton } from "@/shared/components/PasswordVisibilityButton";
import { getUserFacingErrorMessage } from "@/shared/lib/userFacingError";

export function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [credentialsError, setCredentialsError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { loginWithUsername, } = useAuth();
  const { logoDataUrl, bannerDataUrl } = useSalonBranding();
  const navigate = useNavigate();
  const location = useLocation();
  const loginTitle = "Sign in";
  const loginDescription = "Admin and staff access only.";
  const fallbackBanner = "/salon-login-illustration.svg";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    setFieldErrors({});
    setCredentialsError(false);
    if (!username.trim()) {
      setFieldErrors({ username: "Please enter your email or username." });
      return;
    }
    if (!password) {
      setFieldErrors({ password: "Please enter your password." });
      return;
    }
    setIsSubmitting(true);

    try {
      const profile = await loginWithUsername({ username, password });
      const roleHome = profile.accountRole === "admin" ? "/lyn-co/admin" : "/lyn-co/staff";
      const requestedLocation = location.state?.from;
      const requestedPath = requestedLocation?.pathname;
      const canResumeRequestedPath = typeof requestedPath === "string"
        && (requestedPath === roleHome || requestedPath.startsWith(`${roleHome}/`));

      navigate(
        canResumeRequestedPath
          ? {
              pathname: requestedPath,
              search: typeof requestedLocation.search === "string" ? requestedLocation.search : "",
              hash: typeof requestedLocation.hash === "string" ? requestedLocation.hash : "",
            }
          : roleHome,
        { replace: true },
      );
    } catch (error) {
      console.error("Sign-in failed:", error);
      const message = getUserFacingErrorMessage(error, "Unable to sign in right now. Please try again.");
      const isCredentialError = /password|username|credential/i.test(message);
      setCredentialsError(isCredentialError);
      setFieldErrors({ password: isCredentialError ? "Username or password is incorrect." : message });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="login-page flex min-h-screen items-center justify-center p-4 sm:p-6">
      <style>{`
        input:-webkit-autofill,
        input:-webkit-autofill:hover,
        input:-webkit-autofill:focus {
          -webkit-box-shadow: 0 0 0 1000px var(--app-surface) inset;
          -webkit-text-fill-color: var(--app-ink);
          caret-color: var(--app-ink);
          transition: background-color 9999s ease-out;
        }
      `}</style>

      <main className="login-card flex w-full max-w-[420px] flex-col items-center justify-center overflow-hidden rounded-[24px] border-0 bg-[var(--app-surface)] shadow-[var(--app-shadow)] sm:max-w-[500px] lg:min-h-[496px] lg:max-w-[846px] lg:flex-row lg:p-0">
        <aside className="login-visual relative flex h-44 w-full shrink-0 overflow-hidden lg:h-[496px] lg:w-[55%]">
          <img
            src={bannerDataUrl || fallbackBanner}
            alt=""
            aria-hidden="true"
            className="theme-aware-image absolute inset-0 h-full w-full object-cover"
            onError={(event) => {
              if (event.currentTarget.src.endsWith(fallbackBanner)) return;
              event.currentTarget.src = fallbackBanner;
            }}
          />
          <div className="login-visual-wash absolute inset-0" />
          <div className="absolute left-5 top-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-white/95 p-2 shadow-sm">
            <SalonLogoImage
              src={logoDataUrl || DEFAULT_SALON_LOGO_SRC}
              alt="Lyn & Co Salon and Spa logo"
              className="h-full w-full object-contain"
            />
          </div>
        </aside>
        <section className="relative z-10 flex w-full items-center justify-center rounded-[24px] bg-[var(--app-surface)] px-6 py-8 text-center sm:px-10 lg:-ml-6 lg:w-[calc(45%+1.5rem)] lg:self-stretch lg:px-10 lg:py-12">
          <div className="login-form-panel w-full max-w-[340px]">
            <h1 className="mb-3 text-center font-display text-3xl font-semibold text-[var(--app-ink)]">
              {loginTitle}
            </h1>
            <p className="mb-7 text-center text-sm leading-6 text-[var(--app-ink-muted)]">
              {loginDescription}
            </p>
            <form onSubmit={handleSubmit} noValidate autoComplete="off" className="space-y-3">
              <div className="space-y-2.5">
                <div className={`login-field-control relative h-12 rounded-[10px] border bg-[var(--app-surface)] transition ${fieldErrors.username || credentialsError ? "has-error border-danger" : "border-[var(--app-border)]"}`}>
                  <input
                    id="username"
                    type="text"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      setFieldErrors({});
                      setCredentialsError(false);
                    }}
                    placeholder="Username or email"
                    autoComplete="username"
                    required
                    aria-invalid={Boolean(fieldErrors.username || credentialsError)}
                    aria-describedby={fieldErrors.username ? "username-error" : credentialsError ? "password-error" : undefined}
                    className="h-full w-full appearance-none rounded-[10px] bg-transparent px-4 py-3 text-sm leading-5 text-[var(--app-ink)] outline-none placeholder:text-[var(--app-ink-muted)]"
                  />
                </div>
                {fieldErrors.username && <p id="username-error" role="alert" className="login-field-error text-center text-xs text-danger">{fieldErrors.username}</p>}

                <div className={`login-field-control relative h-12 rounded-[10px] border bg-[var(--app-surface)] transition ${fieldErrors.password ? "has-error border-danger" : "border-[var(--app-border)]"}`}>
                  <input
                    id="password"
                    className="login-password-input h-full w-full appearance-none rounded-[10px] bg-transparent px-4 py-3 pr-11 text-sm leading-5 text-[var(--app-ink)] outline-none placeholder:text-[var(--app-ink-muted)]"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setFieldErrors({});
                      setCredentialsError(false);
                    }}
                    placeholder="Password"
                    autoComplete="current-password"
                    required
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? "password-error" : undefined}
                  />
                  <PasswordVisibilityButton
                    visible={showPassword}
                    onToggle={() => setShowPassword((previous) => !previous)}
                  />
                </div>
                {fieldErrors.password && <p id="password-error" role="alert" className="login-field-error text-center text-xs text-danger">{fieldErrors.password}</p>}
              </div>

              <p className="pt-2 text-right text-xs text-[var(--app-ink-muted)]">
                Forgot password? <span className="font-semibold text-[var(--app-accent)]">Contact admin</span>
              </p>

              <button
                type="submit"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
                className="login-submit !mt-4 block h-11 w-full appearance-none rounded-[9px] bg-[var(--app-button)] py-2.5 text-center text-sm font-semibold text-[var(--app-button-text)] transition-colors hover:bg-[var(--app-button-hover)] disabled:cursor-wait disabled:opacity-50"
              >
                <span aria-live="polite">{isSubmitting ? "Signing in..." : "Sign in"}</span>
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}