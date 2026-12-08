import type { Metadata } from 'next'
import { PAGE_TITLES } from '@/lib/page-titles'

export const metadata: Metadata = { title: PAGE_TITLES['/first-login'] }

export default function FirstLoginLayout({ children }: { children: React.ReactNode }) {
  return children
}
