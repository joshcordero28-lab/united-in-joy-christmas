"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { GuideDocument, GuideSection } from "@/content/guide/types";

type Props = {
  role: "ORGANIZER" | "STAFF";
  displayName: string;
  lastUpdated: string;
  guides: GuideDocument[];
  dashboardHref: string;
};

function sectionSearchBlob(section: GuideSection): string {
  return [
    section.title,
    section.summary,
    section.note,
    section.pending,
    ...(section.keywords || []),
    ...(section.steps || []).flatMap((s) => [s.title || "", s.body]),
    ...(section.bullets || []),
    ...(section.callouts || []).flatMap((c) => [c.label, c.body]),
    ...(section.links || []).map((l) => l.label),
  ]
    .join(" ")
    .toLowerCase();
}

export function GuideView({
  role,
  displayName,
  lastUpdated,
  guides,
  dashboardHref,
}: Props) {
  const [query, setQuery] = useState("");
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guides;
    return guides
      .map((guide) => ({
        ...guide,
        sections: guide.sections.filter((section) => {
          const blob = `${guide.title} ${guide.description} ${sectionSearchBlob(section)}`;
          return blob.includes(q);
        }),
      }))
      .filter((g) => g.sections.length > 0);
  }, [guides, query]);

  useEffect(() => {
    const hash = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") : "";
    if (!hash) return;
    setOpenIds((prev) => ({ ...prev, [hash]: true }));
    // Delay so content is painted before scroll.
    const t = window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(t);
  }, []);

  function toggle(id: string) {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function expandAllVisible() {
    const next: Record<string, boolean> = {};
    for (const g of filtered) {
      for (const s of g.sections) next[s.id] = true;
    }
    setOpenIds(next);
  }

  function collapseAll() {
    setOpenIds({});
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-[var(--green)]">
            User Guide
          </p>
          <h1 className="brand-mark text-4xl text-[var(--red)]">How to run the event</h1>
          <p className="mt-2 text-[var(--ink-soft)]">
            Signed in as {displayName} · {role}
            {role === "ORGANIZER"
              ? " · Staff guide + Organizer guide"
              : " · Staff guide only"}
          </p>
          <p className="mt-1 text-xs text-[var(--ink-soft)]">Last updated: {lastUpdated}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={dashboardHref} className="btn btn-primary !min-h-11 !px-4 !text-sm">
            Back to dashboard
          </Link>
          {role === "ORGANIZER" && (
            <Link href="/staff" className="btn btn-secondary !min-h-11 !px-4 !text-sm">
              Check-in desk
            </Link>
          )}
        </div>
      </div>

      <div className="panel space-y-3 p-4 sm:p-5">
        <label className="block text-sm font-extrabold text-[var(--ink)]" htmlFor="guide-search">
          Search the guide
        </label>
        <input
          id="guide-search"
          className="field"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Try: scan, Private Guest Code, Live Voting, Already checked in…"
          autoComplete="off"
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary !min-h-10 !px-3 !text-sm" onClick={expandAllVisible}>
            Expand matches
          </button>
          <button type="button" className="btn btn-secondary !min-h-10 !px-3 !text-sm" onClick={collapseAll}>
            Collapse all
          </button>
        </div>
      </div>

      <nav className="panel p-4 sm:p-5" aria-label="Table of contents">
        <h2 className="brand-mark text-2xl text-[var(--red)]">Contents</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {filtered.map((guide) => (
            <div key={guide.id}>
              <p className="text-sm font-extrabold text-[var(--green)]">{guide.title}</p>
              <ul className="mt-2 space-y-1 text-sm">
                {guide.sections.map((section) => (
                  <li key={section.id}>
                    <a
                      className="text-[var(--ink)] underline-offset-2 hover:underline"
                      href={`#${section.id}`}
                      onClick={() => setOpenIds((prev) => ({ ...prev, [section.id]: true }))}
                    >
                      {section.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {filtered.length === 0 && (
            <p className="text-sm text-[var(--ink-soft)]">No sections match that search.</p>
          )}
        </div>
      </nav>

      {filtered.map((guide) => (
        <section key={guide.id} className="space-y-3">
          <div className="border-b border-[var(--red)]/10 pb-2">
            <h2 className="brand-mark text-3xl text-[var(--red)]">{guide.title}</h2>
            <p className="mt-1 text-sm text-[var(--ink-soft)]">{guide.description}</p>
          </div>
          {guide.sections.map((section) => {
            const open = Boolean(openIds[section.id]) || Boolean(query.trim());
            return (
              <article
                key={section.id}
                id={section.id}
                className="panel scroll-mt-24 overflow-hidden"
              >
                <button
                  type="button"
                  className="flex w-full items-start justify-between gap-3 p-4 text-left sm:p-5"
                  onClick={() => toggle(section.id)}
                  aria-expanded={open}
                >
                  <div>
                    <h3 className="brand-mark text-xl text-[var(--red)] sm:text-2xl">
                      {section.title}
                    </h3>
                    <p className="mt-1 text-sm text-[var(--ink-soft)]">{section.summary}</p>
                  </div>
                  <span className="mt-1 shrink-0 rounded-full border border-[var(--red)]/20 px-2 py-0.5 text-xs font-bold text-[var(--ink-soft)]">
                    {open ? "Hide" : "Show"}
                  </span>
                </button>
                {open && (
                  <div className="space-y-4 border-t border-[var(--red)]/10 px-4 pb-5 pt-4 sm:px-5">
                    {section.steps && section.steps.length > 0 && (
                      <ol className="list-decimal space-y-3 pl-5 text-sm sm:text-base">
                        {section.steps.map((step, i) => (
                          <li key={`${section.id}-step-${i}`} className="pl-1">
                            {step.title && (
                              <p className="font-extrabold text-[var(--ink)]">{step.title}</p>
                            )}
                            <p className="text-[var(--ink-soft)]">{step.body}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                    {section.bullets && section.bullets.length > 0 && (
                      <ul className="list-disc space-y-2 pl-5 text-sm text-[var(--ink-soft)]">
                        {section.bullets.map((b, i) => (
                          <li key={`${section.id}-b-${i}`}>{b}</li>
                        ))}
                      </ul>
                    )}
                    {section.callouts && section.callouts.length > 0 && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {section.callouts.map((c) => (
                          <div
                            key={`${section.id}-${c.label}`}
                            className="rounded-xl border border-[var(--red)]/10 bg-white/80 p-3"
                          >
                            <p className="text-sm font-extrabold text-[var(--green)]">{c.label}</p>
                            <p className="mt-1 text-sm text-[var(--ink-soft)]">{c.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {section.note && (
                      <p className="rounded-xl border border-[var(--gold)]/40 bg-[var(--cream-deep)]/80 p-3 text-sm text-[var(--ink)]">
                        <span className="font-extrabold">Note: </span>
                        {section.note}
                      </p>
                    )}
                    {section.pending && (
                      <p className="rounded-xl border border-dashed border-[var(--red)]/35 bg-white p-3 text-sm text-[var(--ink)]">
                        <span className="font-extrabold text-[var(--red)]">Pending: </span>
                        {section.pending}
                      </p>
                    )}
                    {section.links && section.links.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {section.links.map((link) => (
                          <Link
                            key={`${section.id}-${link.href}-${link.label}`}
                            href={link.href}
                            className="btn btn-secondary !min-h-10 !px-3 !text-sm"
                          >
                            {link.label}
                          </Link>
                        ))}
                      </div>
                    )}
                    {/* Lightweight interface cues — CSS mock, no large image assets */}
                    {section.id === "staff-scanner-results" && (
                      <div className="grid gap-2 sm:grid-cols-3" aria-hidden>
                        <div className="rounded-xl border-2 border-emerald-500/50 bg-emerald-50 p-3 text-center text-xs font-semibold text-emerald-900">
                          Green · Checked in: Name
                        </div>
                        <div className="rounded-xl border-2 border-orange-400/60 bg-orange-50 p-3 text-center text-xs font-semibold text-orange-950">
                          Orange · Already checked in…
                        </div>
                        <div className="rounded-xl border-2 border-red-500/50 bg-red-50 p-3 text-center text-xs font-semibold text-red-950">
                          Red · Invalid / unsuccessful
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}
