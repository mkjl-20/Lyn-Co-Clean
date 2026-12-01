import { Navigate } from "react-router-dom";
import { AdminBusinessModules } from "../../../../admin/features/businessModules/pages/AdminBusinessModules";
import { useAuth } from "../../../../../shared/context/useAuth";
import { hasStaffRole } from "@/shared/lib/staffRoles";

export default function StaffPosPage() {
  const { currentUser } = useAuth();

  if (!hasStaffRole(currentUser?.staffRole, "receptionist")) {
    return <Navigate to="/unauthorized" replace />;
  }

  return (
    <div className="pastel-pink-gradient-page flex min-h-full flex-col text-ink">
      <header className="flex items-center border-b border-mist bg-white/80 px-4 py-3 sm:px-6">
        <h1 className="font-display text-xl font-semibold">Front desk POS</h1>
      </header>
      <AdminBusinessModules module="pos-transactions" showPaymentHistory={false} />
    </div>
  );
}
