import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getUserFarmAndRole } from '@/utils/rbac'
import StaffTasksClient, { type StaffTaskItem } from './StaffTasksClient'

function getKarachiDateString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export default async function StaffTasksPage() {
  const { user, farm, role, isSuspended } = await getUserFarmAndRole()
  if (!user) return redirect('/login')
  if (isSuspended) {
    return redirect(
      '/suspended?error=' +
        encodeURIComponent('Aapka account is farm se Suspended hai. Admin se rabta karein.')
    )
  }
  if (!farm) return redirect('/onboarding')

  const todayKarachi = getKarachiDateString()
  const supabase = await createClient()

  let query = supabase
    .from('team_tasks')
    .select(
      'id, farm_id, assigned_to, title, category, due_date, priority, status, done_at, done_note, completed_at, created_at'
    )
    .eq('farm_id', farm.id)

  if (role !== 'admin') {
    query = query.eq('assigned_to', user.id)
  }

  const { data: rows } = await query
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })

  const initialTasks: StaffTaskItem[] = (rows || []).map((r: any) => ({
    id: r.id,
    farm_id: r.farm_id,
    assigned_to: r.assigned_to,
    title: r.title,
    category: r.category || 'General',
    due_date: r.due_date || null,
    priority: r.priority === 'high' || r.priority === 'low' ? r.priority : 'normal',
    status: r.status === 'done' ? 'done' : r.status === 'cancelled' ? 'cancelled' : 'pending',
    done_at: r.done_at || r.completed_at || null,
    done_note: r.done_note || null,
  }))

  return (
    <div className="min-h-screen bg-slate-50 py-6 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Mere Kaam (Tasks)</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              {farm.farm_name} · Aaj ki tareekh: <strong>{todayKarachi}</strong>
            </p>
          </div>
          <Link
            href="/animals"
            className="px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-base font-semibold text-slate-800 hover:bg-slate-100"
          >
            ← Livestock
          </Link>
        </div>

        <StaffTasksClient
          farmId={farm.id}
          userId={user.id}
          isAdmin={role === 'admin'}
          todayKarachi={todayKarachi}
          initialTasks={initialTasks}
        />
      </div>
    </div>
  )
}