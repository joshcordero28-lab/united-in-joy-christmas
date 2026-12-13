import Image from "next/image";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { Sparkles } from "@/components/Sparkles";
import { ScriptWatermark } from "@/components/ScriptWatermark";
import { OrnamentRow } from "@/components/OrnamentRow";
import { HomeHeroCtas } from "@/components/HomeHeroCtas";
import { HeroFeaturedVideo } from "@/components/HeroFeaturedVideo";
import { GuestCounter } from "@/components/GuestCounter";
import { getCapacitySnapshot } from "@/lib/capacity";
import { getEventConfig } from "@/lib/event";
import { publicGuestDisplay } from "@/lib/guest-display";
import { isEventArchived } from "@/lib/event-archive";
import { getVoterSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  if (await isEventArchived()) {
    try {
      const voter = await getVoterSession();
      voter.destroy();
    } catch {
      // Session secret issues must not reopen the public site.
    }
    return (
      <div className="page-shell">
        <div className="hero-red relative overflow-hidden">
          <ScriptWatermark />
          <Sparkles />
          <SiteHeader onRed compact />
          <section className="relative z-10 mx-auto flex w-full max-w-3xl flex-col justify-center px-4 pb-16 pt-6 text-center">
            <OrnamentRow />
            <p className="script-mark text-3xl text-[var(--cream)] sm:text-4xl">Christmas</p>
            <h1 className="brand-mark mt-2 text-5xl leading-[0.95] text-[var(--cream)] sm:text-7xl">
              UNITED IN JOY
            </h1>
            <p className="script-mark mt-2 text-3xl text-[var(--gold-bright)] sm:text-4xl">
              Christmas 2026
            </p>
            <p className="mt-8 text-2xl font-extrabold text-[var(--gold-bright)] sm:text-3xl">
              Thank you for celebrating with us!
            </p>
            <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-[var(--cream)]/95 sm:text-xl">
              Our Christmas celebration has officially concluded. We are grateful for your
              participation, fellowship, and support.
            </p>
            <p className="mt-6 text-xl font-extrabold text-[var(--gold-soft)]">
              To God be all the glory!
            </p>
            <p className="mt-8 text-base font-bold tracking-wide text-[var(--cream)]">
              The event website is now closed.
            </p>
          </section>
        </div>
        <SiteFooter />
      </div>
    );
  }

  const [event, guests] = await Promise.all([
    getEventConfig(),
    getCapacitySnapshot({ bypassCache: true }),
  ]);

  return (
    <div className="page-shell">
      <div className="hero-red relative overflow-hidden">
        <ScriptWatermark />
        <Sparkles />
        <SiteHeader onRed />

        <section className="relative z-10 mx-auto flex w-full max-w-5xl flex-col justify-center px-4 pb-6 pt-2 sm:pb-8">
          <OrnamentRow />
          <p className="animate-rise mb-3 text-xs font-extrabold uppercase tracking-[0.22em] text-[var(--gold-soft)] sm:text-sm">
            Food · Games · Worship · Raffle · Fellowship
          </p>
          <p className="script-mark animate-rise text-3xl text-[var(--cream)] sm:text-4xl">
            Christmas
          </p>
          <h1 className="brand-mark animate-rise mt-1 max-w-4xl text-5xl leading-[0.95] text-[var(--cream)] sm:text-7xl md:text-8xl">
            UNITED IN JOY
          </h1>
          <p className="script-mark animate-rise-delay mt-1 text-3xl text-[var(--gold-bright)] sm:text-4xl">
            Christmas 2026
          </p>
          <p className="animate-rise-delay mt-4 max-w-2xl text-xl font-extrabold leading-snug tracking-wide text-[var(--gold-bright)] sm:text-2xl md:text-3xl">
            United in Worship,
            <br />
            Grateful in Heart,
            <br />
            Joyful in Christ!
          </p>
          <p className="animate-rise-delay mt-3 max-w-xl text-lg text-[var(--cream)]/90 sm:text-xl">
            A gathering of thanksgiving and celebration — get your QR ticket and join
            the Christmas Group Talent Show.
          </p>
          <HomeHeroCtas />
          <GuestCounter initial={publicGuestDisplay(guests)} />
          <p className="mt-8 text-sm text-[var(--cream)]/70">
            {event.dateLabel} · {event.venueLabel}
          </p>
        </section>

        <HeroFeaturedVideo />
      </div>

      <section className="relative w-full overflow-hidden bg-[var(--cream)]">
        <Image
          src="/brand/united-in-joy-flyer-2026.jpg"
          alt="You're Invited! United in Joy Christmas Celebration 2026 — worship, talent show, dinner & fellowship. December 13, 2026 after church service. Max 120 attendees."
          width={1672}
          height={941}
          className="mx-auto h-auto w-full max-w-5xl object-contain"
          priority
          sizes="(max-width: 1024px) 100vw, 1024px"
        />
      </section>

      <section className="relative w-full overflow-hidden bg-[var(--red)]">
        <Image
          src="/brand/talent-show-flyer-2026.png"
          alt="Join the Talent Show — United in Joy Christmas Celebration 2026"
          width={1672}
          height={941}
          className="mx-auto h-auto w-full max-w-5xl object-contain"
        />
      </section>

      <SiteFooter />
    </div>
  );
}
