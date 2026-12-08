/** Subtle string of Christmas lights for raffle presentation. */
export function ChristmasLights() {
  const bulbs = Array.from({ length: 18 }, (_, i) => i);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between px-2 pt-2 md:px-6"
    >
      {bulbs.map((i) => (
        <span
          key={i}
          className="raffle-bulb"
          style={{
            animationDelay: `${(i % 6) * 0.35}s`,
            background:
              i % 3 === 0
                ? "var(--gold-bright)"
                : i % 3 === 1
                  ? "var(--red-soft)"
                  : "var(--green-soft)",
          }}
        />
      ))}
    </div>
  );
}
