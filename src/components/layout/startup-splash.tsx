"use client";

import * as React from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { Code2, Sparkles } from "lucide-react";

gsap.registerPlugin(useGSAP);

const SPLASH_KEY = "devsync_startup_splash_shown";

export function StartupSplash() {
  const [done, setDone] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (done || !rootRef.current) return;
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      const alreadySeen = Boolean(sessionStorage.getItem(SPLASH_KEY));

      if (reduced || alreadySeen) {
        gsap.set(rootRef.current, { display: "none" });
        return;
      }

      sessionStorage.setItem(SPLASH_KEY, "1");

      const tl = gsap.timeline({
        onComplete: () => setDone(true),
      });

      tl.from(".splash-emblem", {
        scale: 0.65,
        opacity: 0,
        rotation: -12,
        duration: 0.34,
        ease: "back.out(1.8)",
      })
        .from(
          ".splash-stagger",
          {
            y: 14,
            opacity: 0,
            stagger: 0.06,
            duration: 0.26,
            ease: "power3.out",
          },
          "-=0.16"
        )
        .fromTo(
          ".splash-bar",
          { scaleX: 0 },
          { scaleX: 1, duration: 0.4, ease: "power2.inOut" },
          "-=0.16"
        )
        .to(rootRef.current, {
          opacity: 0,
          y: -14,
          duration: 0.26,
          ease: "power2.in",
          delay: 0.05,
        });
    },
    { scope: rootRef, dependencies: [done] }
  );

  if (done) return null;

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background bg-ide-mesh bg-grid-subtle px-6"
    >
      <div className="flex flex-col items-center text-center">
        <div className="splash-emblem relative mb-5 flex size-18 items-center justify-center rounded-2xl border border-sky-400/30 bg-gradient-to-br from-sky-500/20 via-violet-500/20 to-emerald-500/20 shadow-[0_0_40px_rgba(56,189,248,0.2)]">
          <Code2 className="size-8 text-sky-300" />
          <span className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border border-violet-400/40 bg-violet-500/20 text-violet-300">
            <Sparkles className="size-3.5" />
          </span>
        </div>

        <h2 className="splash-stagger gradient-text-brand text-2xl font-bold tracking-tight">
          DevSync
        </h2>
        <p className="splash-stagger mt-1.5 text-xs tracking-wide text-muted-foreground">
          Cloud IDE · Real-Time Sync · Nemotron AI
        </p>

        <div className="splash-stagger mt-6 h-1 w-48 overflow-hidden rounded-full bg-secondary">
          <div className="splash-bar h-full w-full origin-left rounded-full bg-gradient-to-r from-sky-400 via-violet-400 to-emerald-400" />
        </div>
      </div>
    </div>
  );
}
