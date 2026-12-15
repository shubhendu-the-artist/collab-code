import type { Metadata } from "next";
import "./globals.css";
import { APP_NAME, APP_TAGLINE } from "@/lib/constants";
import { StartupSplash } from "@/components/layout/startup-splash";
import { MotionProvider } from "@/components/ui/motion";
import { TooltipProvider } from "@/components/ui/tooltip";

export const metadata: Metadata = {
  title: {
    default: `${APP_NAME} — Collaborative AI Code Editor`,
    template: `%s | ${APP_NAME}`,
  },
  description: APP_TAGLINE,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body
        className="min-h-full bg-background text-foreground flex flex-col selection:bg-primary/25 selection:text-foreground"
        suppressHydrationWarning
      >
        <MotionProvider>
          <StartupSplash />
          <TooltipProvider delayDuration={250}>{children}</TooltipProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
