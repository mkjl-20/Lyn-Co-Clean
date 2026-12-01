import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { AccountProfilePage } from "@/shared/components/AccountProfilePage";
import { StaffServiceHistory } from "@/modules/staff/features/history/components/StaffServiceHistory";

export default function StaffProfilePage() {
  const { hash } = useLocation();
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  useEffect(() => {
    if (hash === "#staff-service-history") {
      document.getElementById("staff-service-history")?.scrollIntoView({ block: "start" });
    }
  }, [hash]);

  return (
    <div className="account-profile-shell pastel-pink-gradient-page flex min-h-full flex-col text-ink">
      <div className="flex-1">
        <AccountProfilePage
          portalLabel="Lyn & Co Staff"
          passwordPath="/lyn-co/staff/change-password"
          backPath="/lyn-co/staff"
          profileKind="staff"
          accessTitle="My work"
          quickLinks={[
            { label: "My service history", path: "/lyn-co/staff/profile#staff-service-history" },
          ]}
          onEditingChange={setIsEditingProfile}
        />
        {!isEditingProfile && (
        <section id="staff-service-history" aria-labelledby="staff-service-history-title" className="mx-auto w-full max-w-3xl scroll-mt-4 px-3 pb-6 sm:px-5">
          <h1 id="staff-service-history-title" className="mb-3 font-display text-xl font-semibold text-ink">My service history</h1>
          <StaffServiceHistory />
        </section>
        )}
      </div>
    </div>
  );
}
