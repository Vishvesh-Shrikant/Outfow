import type { Metadata, Viewport } from "next"
import { Inter } from "next/font/google"
import { Pwa } from "./pwa"
import "./globals.css"

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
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
  themeColor: "#0B0D10",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" data-scroll-behavior="smooth" className={inter.variable} suppressHydrationWarning>
      <body className={inter.className}>
        {children}
        <Pwa />
      </body>
    </html>
  )
}
