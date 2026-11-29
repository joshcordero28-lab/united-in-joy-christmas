"use client";

import { useEffect, useRef, useState } from "react";

const VIDEO_SRC = "/brand/hero-united-in-joy.mp4";
const POSTER_SRC = "/brand/hero-united-in-joy-poster.jpg";

/**
 * Featured hero promo — playable with sound (not a muted full-bleed background).
 * Respects prefers-reduced-motion: starts paused on the poster until the guest plays.
 */
export function HeroFeaturedVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!reducedMotion) return;
    const el = videoRef.current;
    if (!el) return;
    el.pause();
  }, [reducedMotion]);

  function handlePlay() {
    const el = videoRef.current;
    if (!el) return;
    setStarted(true);
    void el.play().catch(() => {
      /* autoplay policies / user cancel — keep poster + controls */
    });
  }

  return (
    <div className="hero-featured-video animate-rise-delay">
      <div className="hero-featured-video__frame">
        <video
          ref={videoRef}
          className="hero-featured-video__media"
          src={VIDEO_SRC}
          poster={POSTER_SRC}
          controls={started}
          playsInline
          preload="metadata"
          controlsList="nodownload"
          aria-label="United in Joy Christmas celebration promo video from CCF Thailand"
        >
          <a href={VIDEO_SRC}>Download the United in Joy promo video</a>
        </video>

        {!started && (
          <button
            type="button"
            className="hero-featured-video__play"
            onClick={handlePlay}
            aria-label="Play United in Joy promo video"
          >
            <span className="hero-featured-video__play-icon" aria-hidden>
              ▶
            </span>
            <span className="hero-featured-video__play-label">
              {reducedMotion ? "Play video" : "Watch with sound"}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
