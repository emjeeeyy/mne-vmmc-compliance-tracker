import type { Metadata } from 'next'
import Profile from '@/screens/Profile'
import { PAGE_TITLES } from '@/lib/page-titles'

export const metadata: Metadata = { title: PAGE_TITLES['/profile'] }

export default function ProfilePage() {
  return <Profile />
}
