import { AccountProfilePage } from "@/shared/components/AccountProfilePage";

export function AdminAccountPage() {
  return (
    <AccountProfilePage
      portalLabel="Lyn & Co Admin"
      passwordPath="/lyn-co/admin/change-password"
      profileKind="admin"
      accessTitle="Admin tools"
      settingsPath="/lyn-co/admin/module/settings-branding"
      quickLinks={[
        { label: "Queue control", path: "/lyn-co/admin/queue" },
        { label: "Analytics & forecast", path: "/lyn-co/admin/analytics" },
        { label: "Staff management", path: "/lyn-co/admin/staff" },
      ]}
      activityPath="/lyn-co/admin/module/audit-logs"
      wideLayout
      removeCoverBackground
    />
  );
}
