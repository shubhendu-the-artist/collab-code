"use client";

import * as React from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { Code2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

interface LoadingStateProps {
  label?: string;
  fullScreen?: boolean;
  className?: string;
}

export function LoadingState({
  label = "Loading project...",
  fullScreen = false,
  className,
}: LoadingStateProps) {
  const scopeRef = React.useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (!scopeRef.current) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      gsap.to(".loader-ring-outer", {
        rotation: 360,
        repeat: -1,
        duration: 2.2,
        ease: "linear",
      });

      gsap.to(".loader-ring-inner", {
        rotation: -360,
        repeat: -1,
        duration: 1.5,
        ease: "linear",
      });

      gsap.to(".loader-dot", {
        y: -5,
        opacity: 1,
        stagger: { each: 0.14, repeat: -1, yoyo: true },
        duration: 0.45,
        ease: "sine.inOut",
      });
    },
    { scope: scopeRef }
  );

  return (
    <div
      ref={scopeRef}
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-4 text-xs text-muted-foreground",
        fullScreen
          ? "min-h-screen w-full bg-background bg-ide-mesh bg-grid-subtle px-6"
          : "py-12",
        className
      )}
    >
      <div className="relative flex size-16 items-center justify-center">
        <div className="loader-ring-outer absolute inset-0 rounded-full border-2 border-transparent border-t-sky-400 border-r-violet-400/70" />
        <div className="loader-ring-inner absolute inset-2 rounded-full border-2 border-transparent border-b-emerald-400 border-l-amber-300/70" />
        <div className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/20 via-violet-500/20 to-emerald-500/20 border border-white/10 text-sky-300">
          <Code2 className="size-4" />
        </div>
      </div>

      <div className="flex flex-col items-center gap-2">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <div className="flex items-center gap-1.5">
          <span className="loader-dot size-1.5 rounded-full bg-sky-400 opacity-40" />
          <span className="loader-dot size-1.5 rounded-full bg-violet-400 opacity-40" />
          <span className="loader-dot size-1.5 rounded-full bg-emerald-400 opacity-40" />
        </div>
      </div>
    </div>
  );
}

export function PanelSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="space-y-2.5 p-3">
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton
          key={index}
          className={cn(
            "h-4",
            index % 3 === 0 ? "w-5/6" : index % 3 === 1 ? "w-2/3" : "w-3/4"
          )}
        />
      ))}
    </div>
  );
}
