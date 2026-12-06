import { AccountProfilePage } from "@/shared/components/AccountProfilePage";

export function AdminAccountPage() {
  return (
    <AccountProfilePage
      profileKind="admin"
      passwordPath="/lyn-co/admin/change-password"
    />
  );
}
