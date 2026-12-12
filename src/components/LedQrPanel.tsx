"use client";

import { memo } from "react";

type Props = {
  heading: string;
  hint?: string;
  svg: string | null;
  /** Encoded destination, stored for tests. Not shown on screen. */
  destination?: string;
};

/**
 * Stationary LED QR column. Memoized so raffle animation ticks do not
 * remount or repaint the code.
 */
export const LedQrPanel = memo(function LedQrPanel({
  heading,
  hint,
  svg,
  destination,
}: Props) {
  return (
    <aside
      className="led-qr-panel"
      data-testid="led-qr-panel"
      data-qr-destination={destination || ""}
    >
      <p className="led-qr-heading">{heading}</p>
      {svg ? (
        <div
          className="led-qr"
          data-testid="led-qr"
          role="img"
          aria-label={heading}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="led-qr led-qr-placeholder" aria-hidden />
      )}
      {hint ? <p className="led-qr-hint">{hint}</p> : null}
    </aside>
  );
});
