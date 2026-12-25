import { Suspense } from "react";
import { Outlet } from "react-router";
import { Sidebar } from "./Sidebar";
import { CommandPalette } from "./CommandPalette";
import { DemoSandboxNotice } from "./DemoSandboxNotice";
import { ScrapingTracker } from "../ScrapingTracker";
import { OtpPrompt } from "../OtpPrompt";
import { CredentialPrompt } from "../CredentialPrompt";
import { useAppStore } from "../../stores/appStore";
import { useScrollRestoration } from "../../hooks/useScrollRestoration";

export function Layout() {
  const { sidebarOpen } = useAppStore();
  useScrollRestoration();

  return (
    <div className="min-h-dvh bg-[var(--background)]">
      {/* Above the router, so scrapes keep advancing and a waiting 2FA
          prompt stays answerable no matter which page is on screen. */}
      <ScrapingTracker />
      {/* Opened by a push notification's link: an automatic sync waiting
          for its one-time code. */}
      <OtpPrompt />
      {/* Any sync of an account that does not save its whole login. */}
      <CredentialPrompt />
      <Sidebar />
      <CommandPalette />
      <main
        className={`md:transition-[margin] md:duration-300 ${
          sidebarOpen ? "md:ms-64" : "md:ms-20"
        } ms-0 pt-10 pb-14 md:pt-0 md:pb-0`}
      >
        <div className="p-1.5">
          <DemoSandboxNotice />
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
