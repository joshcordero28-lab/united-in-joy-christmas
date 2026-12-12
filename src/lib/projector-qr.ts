import QRCode from "qrcode";

/**
 * High-contrast SVG QR for LED / projector screens.
 * Vector output stays crisp at 4K. Quiet zone is 4 modules (QR spec minimum).
 * Error correction rises with shorter payloads so hall glare is more forgiving.
 */
export async function projectorQrSvg(payload: string): Promise<string> {
  const level = payload.length <= 90 ? "H" : payload.length <= 160 ? "Q" : "M";
  const svg = await QRCode.toString(payload, {
    type: "svg",
    errorCorrectionLevel: level,
    margin: 4,
    color: { dark: "#000000", light: "#ffffff" },
  });
  return svg.replace(/<svg\b/, '<svg width="100%" height="100%" focusable="false"');
}

/** Same guest vote URL the projector already encoded: current origin + poll path. */
export function projectorVoteDestination(origin: string, slug: string): string {
  return `${origin.replace(/\/$/, "")}/live-vote/${encodeURIComponent(slug)}`;
}

/** Same raffle URL the organizer QR already encoded: current origin + live path. */
export function projectorRaffleDestination(origin: string, livePath = "/raffle/live"): string {
  const path = livePath.startsWith("/") ? livePath : `/${livePath}`;
  return `${origin.replace(/\/$/, "")}${path}`;
}
