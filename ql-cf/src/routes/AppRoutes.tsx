import { Suspense, lazy, useEffect, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { ProtectedRoute } from "../shared/routes/ProtectedRoute";

import { StaffPresenceLayout } from "../modules/staff/StaffPresenceLayout";
import { StaffWorkspaceLayout } from "../modules/staff/components/StaffWorkspaceLayout";
import { AdminLayout } from "../modules/admin/components/AdminLayout";
import { NotFoundPage } from "../shared/components/NotFoundPage";

const LoginPage = lazy(() => import("../modules/auth/pages/LoginPage").then((module) => ({ default: module.LoginPage })));
const AdminDashboardPage = lazy(() => import("../modules/admin/features/dashboard/pages/AdminDashboardPage").then((module) => ({ default: module.AdminDashboardPage })));
const AdminQueuePage = lazy(() => import("../modules/admin/features/queue/pages/AdminQueuePage").then((module) => ({ default: module.AdminQueuePage })));
const AdminAnalyticsPage = lazy(() => import("../modules/admin/features/analytics/pages/AdminAnalyticsPage").then((module) => ({ default: module.AdminAnalyticsPage })));
const StaffDashboardPage = lazy(() => import("../modules/staff/features/dashboard/pages/StaffDashboardPage"));
const StaffQueuePage = lazy(() => import("../modules/staff/features/queue/pages/StaffQueuePage"));
const StaffHistoryPage = lazy(() => import("../modules/staff/features/history/pages/StaffHistoryPage"));
const StaffProfilePage = lazy(() => import("../modules/staff/features/profile/pages/StaffProfilePage"));
const StaffChangePasswordPage = lazy(() => import("../modules/staff/features/profile/pages/StaffChangePasswordPage"));
const StaffPosPage = lazy(() => import("../modules/staff/features/pointOfSale/pages/StaffPosPage"));
const CustomerJoinPage = lazy(() => import("../modules/customer/features/queue/pages/CustomerJoinPage").then((module) => ({ default: module.CustomerJoinPage })));
const CustomerLandingPage = lazy(() => import("../modules/customer/features/queue/pages/CustomerLandingPage").then((module) => ({ default: module.CustomerLandingPage })));
const QueueStatusPage = lazy(() => import("../modules/customer/features/queue/pages/QueueStatusPage").then((module) => ({ default: module.QueueStatusPage })));
const PaymentReceiptPage = lazy(() => import("../modules/customer/features/queue/pages/PaymentReceiptPage").then((module) => ({ default: module.PaymentReceiptPage })));
const CustomerAccountPage = lazy(() => import("../modules/customer/features/account/pages/CustomerAccountPage").then((module) => ({ default: module.CustomerAccountPage })));
const CustomerSignupPage = lazy(() => import("../modules/customer/features/account/pages/CustomerAccountPage").then((module) => ({ default: module.CustomerSignupPage })));
const StaffManagementPage = lazy(() => import("../modules/admin/features/staff/pages/StaffManagementPage"));
const AdminModulePage = lazy(() => import("../modules/admin/features/businessModules/pages/AdminModulePage").then((module) => ({ default: module.AdminModulePage })));
const AdminTvPage = lazy(() => import("../modules/admin/features/tv/pages/AdminTvPage").then((module) => ({ default: module.AdminTvPage })));
const AdminAccountPage = lazy(() => import("../modules/admin/features/account/pages/AdminAccountPage").then((module) => ({ default: module.AdminAccountPage })));

export function AppRoutes() {
  return (
    <Suspense fallback={<PageLoading />}>
    <Routes>

      {/* =====================================================
          CUSTOMER
          No login required
      ===================================================== */}

      {/* Customer joins the queue */}
      <Route
        path="/"
        element={<CustomerQueueLanding />}
      />
      <Route path="/join-queue" element={<CustomerJoinPage />} />
      <Route path="/kiosk" element={<KioskSession />}>
        <Route index element={<CustomerJoinPage />} />
        <Route path="queue-status/:entryId" element={<QueueStatusPage />} />
        <Route path="queue-ticket/:entryId" element={<QueueStatusPage />} />
      </Route>

      {/* Customer tracks queue */}
      <Route
        path="/queue-status/:entryId"
        element={<QueueStatusPage />}
      />
      <Route
        path="/queue-ticket/:entryId"
        element={<QueueStatusPage />}
      />
      <Route
        path="/receipt/:entryId"
        element={<PaymentReceiptPage />}
      />
      <Route
        path="/customer-account"
        element={<CustomerAccountPage />}
      />
      <Route
        path="/customer-signup"
        element={<CustomerSignupPage />}
      />

      <Route
        path="/tv"
        element={<AdminTvPage />}
      />


      {/* =====================================================
          AUTH
      ===================================================== */}

      <Route
        path="/login"
        element={<Navigate to="/lyn-co/login" replace />}
      />
      <Route
        path="/staff/login"
        element={<Navigate to="/lyn-co/staff/login" replace />}
      />
      <Route
        path="/admin/login"
        element={<Navigate to="/lyn-co/admin/login" replace />}
      />
      <Route
        path="/lyn-co/staff/login"
        element={<LoginPage />}
      />
      <Route
        path="/lyn-co/admin/login"
        element={<LoginPage />}
      />
      <Route
        path="/lyn-co/login"
        element={<LoginPage />}
      />

      <Route
        path="/unauthorized"
        element={
          <div className="flex min-h-screen items-center justify-center">
            <div className="text-center">
              <h1 className="text-2xl font-bold">
                Not authorized
              </h1>

              <p className="mt-2 text-gray-500">
                You do not have permission to access this page.
              </p>
            </div>
          </div>
        }
      />

      <Route path="*" element={<NotFoundPage />} />

      <Route path="/staff/*" element={<LegacyStaffRedirect />} />
      <Route path="/admin/*" element={<LegacyAdminRedirect />} />

      {/* =====================================================
          STAFF
      ===================================================== */}

      <Route
        element={
          <ProtectedRoute
            allowedRoles={["staff"]}
          />
        }
      >
        <Route element={<StaffPresenceLayout />}>
          <Route element={<StaffWorkspaceLayout />}>
            <Route
              path="/lyn-co/staff"
              element={<StaffDashboardPage />}
            />

            <Route
              path="/lyn-co/staff/queue"
              element={<StaffQueuePage />}
            />
            <Route
              path="/lyn-co/staff/pos"
              element={<StaffPosPage />}
            />

            <Route
              path="/lyn-co/staff/history"
              element={<StaffHistoryPage />}
            />

            <Route
              path="/lyn-co/staff/profile"
              element={<StaffProfilePage />}
            />

            <Route
              path="/lyn-co/staff/change-password"
              element={<StaffChangePasswordPage />}
            />
          </Route>
        </Route>
      </Route>


      {/* =====================================================
          ADMIN
      ===================================================== */}

      <Route
        element={
          <ProtectedRoute
            allowedRoles={["admin"]}
          />
        }
      >
        <Route element={<AdminLayout />}>

        {/* Admin Dashboard */}
        <Route
          path="/lyn-co/admin"
          element={<AdminDashboardPage />}
        />

        {/* Staff Management */}
        <Route
          path="/lyn-co/admin/staff"
          element={<StaffManagementPage />}
        />

        {/* Queue Management */}
        <Route
          path="/lyn-co/admin/queue"
          element={<AdminQueuePage />}
        />
        {/* Analytics */}
        <Route
          path="/lyn-co/admin/analytics"
          element={<AdminAnalyticsPage />}
        />

        <Route path="/lyn-co/admin/tv" element={<AdminTvPage />} />
        <Route path="/lyn-co/admin/account" element={<AdminAccountPage />} />
        <Route path="/lyn-co/admin/change-password" element={<StaffChangePasswordPage />} />

        <Route
          path="/lyn-co/admin/module/forecasting"
          element={<Navigate to="/lyn-co/admin/analytics" replace />}
        />

        <Route
          path="/lyn-co/admin/module/:module"
          element={<AdminModulePage />}
        />

        </Route>

      </Route>

    </Routes>
    </Suspense>
  );
}

function CustomerQueueLanding() {
  const [searchParams] = useSearchParams();
  return searchParams.has("track") ? <QueueStatusPage /> : <CustomerLandingPage />;
}

function LegacyStaffRedirect() {
  const { pathname, search, hash } = useLocation();
  const destination = pathname === "/staff"
    ? "/lyn-co/staff"
    : `/lyn-co${pathname}`;

  return <Navigate to={`${destination}${search}${hash}`} replace />;
}

function LegacyAdminRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`/lyn-co${pathname}${search}${hash}`} replace />;
}

function PageLoading() {
  return (
    <main className="min-h-screen bg-[var(--app-canvas)] px-4 py-8 sm:px-6 lg:px-8" role="status" aria-label="Loading page">
      <span className="sr-only">Loading Lyn &amp; Co…</span>
      <div aria-hidden="true" className="mx-auto max-w-7xl animate-pulse space-y-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[var(--app-surface-soft)]" />
          <div className="space-y-2">
            <div className="h-5 w-40 rounded bg-[var(--app-surface-soft)]" />
            <div className="h-3 w-28 rounded bg-[var(--app-surface-soft)]" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-24 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <div className="h-3 w-2/5 rounded bg-[var(--app-surface-soft)]" />
              <div className="mt-5 h-6 w-1/3 rounded bg-[var(--app-surface-soft)]" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(16rem,0.7fr)]">
          <div className="h-64 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]" />
          <div className="h-64 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]" />
        </div>
      </div>
    </main>
  );
}

const KIOSK_IDLE_TIMEOUT_MS = 2 * 60 * 1000;

function KioskSession() {
  const navigate = useNavigate();
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    let timer: number;
    let lastActivityAt = Date.now();
    const expireSession = () => {
      setResetKey((current) => current + 1);
      void navigate("/kiosk", { replace: true });
      lastActivityAt = Date.now();
      scheduleIdleTimeout();
    };
    const scheduleIdleTimeout = () => {
      window.clearTimeout(timer);
      const remaining = KIOSK_IDLE_TIMEOUT_MS - (Date.now() - lastActivityAt);
      if (remaining <= 0) {
        expireSession();
        return;
      }
      timer = window.setTimeout(expireSession, remaining);
    };
    const recordActivity = () => {
      if (document.visibilityState === "hidden") return;
      lastActivityAt = Date.now();
      scheduleIdleTimeout();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") scheduleIdleTimeout();
    };

    const activityEvents = ["pointerdown", "keydown", "touchstart", "input", "change", "wheel"] as const;
    activityEvents.forEach((event) => window.addEventListener(event, recordActivity));
    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleIdleTimeout();

    return () => {
      window.clearTimeout(timer);
      activityEvents.forEach((event) => window.removeEventListener(event, recordActivity));
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [navigate]);

  return (
    <div key={resetKey}>
      <Outlet />
    </div>
  );
}