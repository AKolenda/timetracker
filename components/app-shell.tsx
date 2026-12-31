"use client"

import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { AppSidebar } from "@/components/app-sidebar"
import { TimerTabIndicator } from "@/components/timer-tab-indicator"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { DisplayCurrencyProvider } from "@/lib/display-currency"
import { StoreProvider } from "@/lib/store"

/** The app around every page except the sign-in, which must not read any data. */
export function AppShell({ children }: { children: ReactNode }) {
  if (usePathname() === "/login") return children
  return (
    <StoreProvider>
      <DisplayCurrencyProvider>
        <TimerTabIndicator />
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset className="min-w-0">
            <div className="px-4 pb-8 sm:px-6">{children}</div>
          </SidebarInset>
        </SidebarProvider>
        <Toaster />
      </DisplayCurrencyProvider>
    </StoreProvider>
  )
}
