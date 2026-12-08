import type { Metadata } from 'next'
import { connection } from 'next/server'
import CookieNotice from '@/components/CookieNotice'
import MotionPreference from '@/components/MotionPreference'
// The app's own copies of its two fonts, so no page waits on (or reports its visitors to) Google.
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
import '@fontsource/public-sans/400.css'
import '@fontsource/public-sans/500.css'
import '@fontsource/public-sans/600.css'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'VMMC Surveillance', template: '%s | VMMC Surveillance' },
  description: 'TB DOTS & Pulmonary Compliance Registry',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The Content-Security-Policy (src/proxy.ts) carries a fresh nonce per request, and Next.js can only stamp it on a page's
  // scripts when the page is rendered for that request. Without this the pages would be prerendered once at build time,
  // carry no nonce, and a strict policy would block all of their scripts.
  await connection()

  return (
    <html lang="en">
      <body>
        <MotionPreference>
          {children}
          <CookieNotice />
        </MotionPreference>
      </body>
    </html>
  )
}
