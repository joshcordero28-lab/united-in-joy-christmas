"use client";

import { useEffect, useRef } from "react";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vr: number;
  color: string;
  life: number;
};

const COLORS = ["#e8b923", "#ffd54a", "#f3d978", "#fff8e7", "#b20000", "#165b33"];

/**
 * Lightweight canvas confetti / fireworks — no extra dependency.
 */
export function GoldConfetti({
  active,
  maxXRatio = 1,
}: {
  active: boolean;
  /** Keep bursts on the content side so the QR stays readable. */
  maxXRatio?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<Particle[]>([]);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    function resize() {
      if (!canvas) return;
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener("resize", resize);

    function burst(cx: number, cy: number, count: number) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * 7;
        particlesRef.current.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 2,
          w: 4 + Math.random() * 6,
          h: 6 + Math.random() * 10,
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.3,
          color: COLORS[Math.floor(Math.random() * COLORS.length)]!,
          life: 1,
        });
      }
    }

    if (active) {
      const span = Math.min(1, Math.max(0.2, maxXRatio));
      burst(canvas.width * span * 0.5, canvas.height * 0.35, 80);
      burst(canvas.width * span * 0.25, canvas.height * 0.45, 40);
      burst(canvas.width * span * 0.75, canvas.height * 0.45, 40);
    }

    let lastBurst = performance.now();

    function frame(now: number) {
      if (!canvas || !ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (active && now - lastBurst > 900) {
        burst(
          canvas.width * Math.min(1, Math.max(0.2, maxXRatio)) * (0.15 + Math.random() * 0.7),
          canvas.height * (0.15 + Math.random() * 0.25),
          28,
        );
        lastBurst = now;
      }

      const next: Particle[] = [];
      for (const p of particlesRef.current) {
        p.vy += 0.12;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= 0.008;
        if (p.life <= 0 || p.y > canvas.height + 40) continue;
        if (p.x > canvas.width * Math.min(1, Math.max(0.2, maxXRatio))) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
        next.push(p);
      }
      particlesRef.current = next;
      rafRef.current = requestAnimationFrame(frame);
    }

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(rafRef.current);
      particlesRef.current = [];
    };
  }, [active, maxXRatio]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-40"
    />
  );
}
