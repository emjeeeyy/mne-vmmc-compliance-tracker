import type { Metadata } from 'next'
import Dashboard from '@/screens/Dashboard'
import { PAGE_TITLES } from '@/lib/page-titles'

export const metadata: Metadata = { title: PAGE_TITLES['/dashboard'] }

export default function DashboardPage() {
  return <Dashboard />
}
