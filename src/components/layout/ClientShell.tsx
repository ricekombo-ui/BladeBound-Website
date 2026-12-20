"use client";

import { usePathname } from "next/navigation";
import { ReactNode } from "react";
import DualityLanding from "@/components/sections/DualityLanding";
import ParticleField from "@/components/ui/ParticleField";
import DiceField from "@/components/ui/DiceField";
import FloatingPlatformBar from "@/components/ui/FloatingPlatformBar";
import AmbientTheme from "@/components/ui/AmbientTheme";
import SiteBackground from "@/components/ui/SiteBackground";

export default function ClientShell({ children, navigation, footer }: { children: ReactNode; navigation: ReactNode; footer: ReactNode }) {
  const pathname = usePathname();
  if (pathname.startsWith("/studio")) return <>{children}</>;
  // The dice intro is for public visitors; it hid the AMC sign-in form.
  const internal = pathname.startsWith("/amc");
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:bg-ember focus:text-void focus:px-4 focus:py-2 focus:rounded focus:text-sm focus:font-semibold"
      >
        Skip to content
      </a>
      {!internal && <DualityLanding />}
      <SiteBackground />
      <ParticleField />
      <DiceField />
      <AmbientTheme />
      {navigation}
      {children}
      {footer}
      <FloatingPlatformBar />
    </>
  );
}
