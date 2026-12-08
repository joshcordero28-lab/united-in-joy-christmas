import Link from "next/link";

/** Compact contextual help control that deep-links into the role-gated guide. */
export function GuideHelpLink({
  sectionId,
  label = "Help",
  className = "",
}: {
  sectionId: string;
  label?: string;
  className?: string;
}) {
  const href = `/guide#${encodeURIComponent(sectionId)}`;
  return (
    <Link
      href={href}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--red)]/25 bg-white text-sm font-extrabold text-[var(--red)] shadow-sm transition hover:border-[var(--gold)] hover:bg-[var(--cream-deep)] ${className}`}
      title={`Open User Guide: ${label}`}
      aria-label={`Open User Guide section: ${label}`}
    >
      ?
    </Link>
  );
}
