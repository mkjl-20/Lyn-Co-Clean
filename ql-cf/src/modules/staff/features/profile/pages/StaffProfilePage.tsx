import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { AccountProfilePage } from "@/shared/components/AccountProfilePage";
import { StaffServiceHistory } from "@/modules/staff/features/history/components/StaffServiceHistory";

export default function StaffProfilePage() {
  const { hash } = useLocation();

  useEffect(() => {
    if (hash === "#staff-service-history") {
      document.getElementById("staff-service-history")?.scrollIntoView({ block: "start" });
    }
  }, [hash]);

  return (
    <AccountProfilePage
      passwordPath="/lyn-co/staff/change-password"
      historyPath="/lyn-co/staff/profile#staff-service-history"
    >
      <section id="staff-service-history" aria-labelledby="staff-service-history-title" className="account-profile__history scroll-mt-4">
        <h2 id="staff-service-history-title">My service history</h2>
        <StaffServiceHistory />
      </section>
    </AccountProfilePage>
  );
}
