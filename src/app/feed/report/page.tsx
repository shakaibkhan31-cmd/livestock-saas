import { connection } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getUserFarmAndRole } from '@/utils/rbac'
import MonthlyFeedReportClient from './MonthlyFeedReportClient'

export const dynamic = 'force-dynamic'

function getKarachiYearMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date())
  return parts.slice(0, 7) // YYYY-MM
}

function getKarachiDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export default async function MonthlyFeedReportPage({
  searchParams,
}: {
  searchParams: Promise<{
    month?: string
    species?: string
  }>
}) {
  await connection()

  const { user, farm, role } = await getUserFarmAndRole()
  if (!user) return redirect('/login')
  if (!farm) return redirect('/onboarding')
  if (role !== 'admin') {
    return redirect(
      '/feed?error=' +
        encodeURIComponent('Unauthorized: Monthly Feed Report is restricted to Admin.')
    )
  }

  const params = await searchParams
  const currentYM = getKarachiYearMonth()
  const todayStr = getKarachiDate()

  const selectedMonth =
    params.month && /^\d{4}-\d{2}$/.test(params.month.trim())
      ? params.month.trim()
      : currentYM

  const selectedSpecies = (params.species || 'All').trim() || 'All'

  const supabase = await createClient()

  const [{ data: feedLogs }, { data: animals, error: animalsError }] = await Promise.all([
    supabase
      .from('feed_logs')
      .select(
        'id, target_species, entry_type, feed_type, quantity_kg, total_cost, log_date, notes, is_allocated'
      )
      .eq('farm_id', farm.id)
      .order('log_date', { ascending: true }),
    supabase
      .from('livestock_master')
      .select('id, tag_id, species, status, acquisition_date, exit_date')
      .eq('farm_id', farm.id),
  ])

  if (animalsError) {
    console.error('[MonthlyFeedReportPage] livestock_master query error:', animalsError.message)
  }

  return (
    <MonthlyFeedReportClient
      farmName={farm.farm_name || 'Livestock ERP'}
      todayStr={todayStr}
      initialMonth={selectedMonth}
      initialSpecies={selectedSpecies}
      allFeedLogs={feedLogs || []}
      allAnimals={animals || []}
      animalsErrorMessage={animalsError?.message || ''}
    />
  )
}