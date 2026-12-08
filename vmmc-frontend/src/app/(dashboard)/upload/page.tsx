import type { Metadata } from 'next'
import Upload from '@/screens/Upload'
import { PAGE_TITLES } from '@/lib/page-titles'

export const metadata: Metadata = { title: PAGE_TITLES['/upload'] }

export default function UploadPage() {
  return <Upload />
}
