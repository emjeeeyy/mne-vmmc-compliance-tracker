import type { Metadata } from 'next'
import Notifications from '@/screens/Notifications'
import { PAGE_TITLES } from '@/lib/page-titles'

export const metadata: Metadata = { title: PAGE_TITLES['/notifications'] }

export default function NotificationsPage() {
  return <Notifications />
}
