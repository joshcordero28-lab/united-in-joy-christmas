import { redirect } from "next/navigation";
import { ClientSiteHeader } from "@/components/ClientSiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { GuideView } from "@/components/guide/GuideView";
import { GUIDE_LAST_UPDATED, guidesForRole } from "@/content/guide";
import { tryRequireValidStaffSession } from "@/lib/staff-session";
import { isEventArchived } from "@/lib/event-archive";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "User Guide · United in Joy Christmas",
  description: "Role-based staff and organizer instructions for United in Joy Christmas.",
  robots: { index: false, follow: false },
};

export default async function GuidePage() {
  const archived = await isEventArchived();
  const staff = await tryRequireValidStaffSession(
    archived ? ["ORGANIZER"] : ["ORGANIZER", "STAFF"],
  );
  if (!staff) {
    redirect(archived ? "/" : "/staff?next=/guide");
  }

  // Server selects content by role so organizer sections are never sent to STAFF.
  const guides = guidesForRole(staff.role);
  const dashboardHref = staff.role === "ORGANIZER" ? "/organizer" : "/staff";

  return (
    <div className="page-shell staff-surface">
      <ClientSiteHeader />
      <GuideView
        role={staff.role}
        displayName={staff.displayName}
        lastUpdated={GUIDE_LAST_UPDATED}
        guides={guides}
        dashboardHref={dashboardHref}
      />
      <SiteFooter />
    </div>
  );
}
