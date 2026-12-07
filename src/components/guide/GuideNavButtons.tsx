import Link from "next/link";
import { GuideHelpLink } from "./GuideHelpLink";

/** Visible User Guide entry + Help icon for dashboard headers. */
export function GuideNavButtons({
  helpSectionId = "staff-getting-started",
}: {
  helpSectionId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href="/guide" className="btn btn-secondary !min-h-11 !px-4 !text-sm">
        User Guide
      </Link>
      <GuideHelpLink sectionId={helpSectionId} label="User Guide home" />
    </div>
  );
}
