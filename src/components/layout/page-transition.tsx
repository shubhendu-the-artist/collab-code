"use client";

import * as React from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

export function PageTransition({ children }: { children: React.ReactNode }) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (!containerRef.current) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      gsap.fromTo(
        ".page-transition-bar",
        { scaleX: 0, opacity: 1 },
        {
          scaleX: 1,
          opacity: 0,
          duration: 0.55,
          ease: "power2.out",
        }
      );

      gsap.fromTo(
        ".page-transition-body",
        { opacity: 0, y: 8 },
        {
          opacity: 1,
          y: 0,
          duration: 0.34,
          ease: "power3.out",
          clearProps: "transform",
        }
      );
    },
    { scope: containerRef }
  );

  return (
    <div ref={containerRef} className="relative min-h-full">
      <div
        aria-hidden="true"
        className="page-transition-bar pointer-events-none fixed top-0 right-0 left-0 z-50 h-0.5 origin-left bg-gradient-to-r from-sky-400 via-violet-400 to-emerald-400"
      />
      <div className="page-transition-body min-h-full">{children}</div>
    </div>
  );
}
