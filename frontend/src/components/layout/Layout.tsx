import { Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router";
import { Sidebar } from "./Sidebar";
import { CommandPalette } from "./CommandPalette";
import { DemoSandboxNotice } from "./DemoSandboxNotice";
import { ScrapingTracker } from "../ScrapingTracker";
import { OtpPrompt } from "../OtpPrompt";
import { useAppStore } from "../../stores/appStore";

export function Layout() {
  const { sidebarOpen } = useAppStore();
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-[var(--background)]">
      {/* Above the router, so scrapes keep advancing and a waiting 2FA
          prompt stays answerable no matter which page is on screen. */}
      <ScrapingTracker />
      {/* Opened by a push notification's link: an automatic sync waiting
          for its one-time code. */}
      <OtpPrompt />
      <Sidebar />
      <CommandPalette />
      <main
        className={`transition-all duration-300 ${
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
