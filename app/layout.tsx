import type { Metadata, Viewport } from "next"
import { Manrope } from "next/font/google"
import { Pwa } from "./pwa"
import "./globals.css"

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-manrope",
  display: "swap",
})

export const metadata: Metadata = {
  title: "Outflow — Personal Finance & Cash-Flow Tracker",
  description:
    "Production personal finance tracker for cash-flow analytics, hierarchical categories, recurring commitments, SIP contributions, and monthly recaps.",
  icons: {
    icon: "/OutflowLogo-Metadata.png",
    apple: "/OutflowLogo-Metadata.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "outflow",
  },
}

export const viewport: Viewport = {
  themeColor: "#F8FAFC",
  width: "device-width",
  initialScale: 1,
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="light" data-scroll-behavior="smooth" className={manrope.variable} suppressHydrationWarning>
      <body className={manrope.className}>
        {children}
        <Pwa />
      </body>
    </html>
  )
}
