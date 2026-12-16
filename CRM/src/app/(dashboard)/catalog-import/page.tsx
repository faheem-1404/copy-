import { requireRole } from '@/lib/auth/account'
import CatalogImportClient from './catalog-import-client'

export const metadata = {
  title: 'Master catalogue import',
}

export default async function CatalogImportPage() {
  await requireRole('admin')
  return <CatalogImportClient />
}
