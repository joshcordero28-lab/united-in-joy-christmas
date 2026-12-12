"use client";

type Choice = {
  id: string;
  label: string;
  votes: number;
};

type Props = {
  choices: Choice[];
  highlightIds?: string[];
  large?: boolean;
  /** Projector sizing via the parent `.led-stage` stylesheet. */
  led?: boolean;
};

export function LiveVoteBars({ choices, highlightIds = [], large, led }: Props) {
  const max = Math.max(1, ...choices.map((c) => c.votes));
  const highlight = new Set(highlightIds);

  return (
    <ul className={led ? "led-bars" : `space-y-3 ${large ? "space-y-5" : ""}`}>
      {choices.map((c) => {
        const pct = Math.round((c.votes / max) * 100);
        const isHot = highlight.has(c.id);
        return (
          <li key={c.id}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span
                className={`font-extrabold ${
                  large ? "text-2xl md:text-4xl" : "text-base"
                } ${isHot ? "text-[var(--gold-bright)]" : "text-[var(--cream)]"}`}
              >
                {c.label}
              </span>
              <span
                className={`tabular-nums font-extrabold ${
                  large ? "text-2xl md:text-4xl" : "text-base"
                } ${isHot ? "text-[var(--gold)]" : "text-[var(--cream)]"}`}
              >
                {c.votes}
              </span>
            </div>
            <div
              className={`overflow-hidden rounded-full bg-black/35 ring-1 ring-white/15 ${
                led ? "led-bar-track" : large ? "h-5 md:h-7" : "h-3"
              }`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={max}
              aria-valuenow={c.votes}
              aria-label={`${c.label}: ${c.votes} votes`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                  isHot
                    ? "bg-gradient-to-r from-[var(--gold)] to-[var(--gold-bright)]"
                    : "bg-gradient-to-r from-[var(--green-soft)] to-[var(--gold)]"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
