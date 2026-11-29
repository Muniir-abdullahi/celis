import { fetchAdminStats, fetchAdminRecentActivity } from "~/server/admin.functions";
import { AdminDashboardContent } from "./admin-dashboard-content";
import { redirect } from "next/navigation";
import { getUserPermissions, requireCurrentUser } from "~/server/auth.server";

export default async function AdminDashboardPage() {
  const actor = await requireCurrentUser();
  const permissions = await getUserPermissions(actor);
  if (!permissions.includes("admin:access") && permissions.includes("marketing:own")) redirect("/admin/marketing/my-commissions");
  const [stats, recentActivity] = await Promise.all([
    fetchAdminStats(),
    fetchAdminRecentActivity(),
  ]);
  return (
    <AdminDashboardContent
      data={{
        counts: stats.counts,
        ordersByStatus: stats.ordersByStatus,
        trend: stats.trend,
        recentActivity,
      }}
    />
  );
}
