import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getUserFarmAndRole } from '@/utils/rbac'
import { getPakistanDateString } from '@/utils/financesHelpers'
import TeamClient, {
  type ActivityLogRow,
  type AnimalOption,
  type AttendanceRow,
  type SalaryPaymentRow,
  type TaskRow,
  type TeamMemberRow,
} from './TeamClient'
import {
  createTask,
  deleteTask,
  editTask,
  markAttendance,
  paySalary,
  removeMember,
  resendInvite,
  saveMember,
  updateMemberInline,
  updateTaskStatus,
} from './actions'

export default async function TeamManagementPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; error?: string }>
}) {
  const params = await searchParams
  const statusMsg = params.msg
  const errorMsg = params.error

  const { user, farm, role, isSuspended } = await getUserFarmAndRole()
  if (!user) return redirect('/login')
  if (isSuspended) {
    return redirect(
      '/suspended?error=' +
        encodeURIComponent('Aapka account is farm se Suspended hai. Admin se rabta karein.')
    )
  }
  if (!farm) return redirect('/onboarding')
  if (role !== 'admin') {
    return redirect('/animals?error=' + encodeURIComponent('Access Denied: Admin only.'))
  }

  const supabase = await createClient()
  const todayStr = getPakistanDateString()
  const currentMonth = todayStr.slice(0, 7)

  const [
    { data: rawMembers },
    { data: rawAttendance },
    { data: rawTasks },
    { data: rawSalaries },
    { data: rawLogs },
    { data: rawAnimals },
  ] = await Promise.all([
    supabase
      .from('farm_users')
      .select('*')
      .eq('farm_id', farm.id)
      .order('joined_at', { ascending: false }),
    supabase
      .from('team_attendance')
      .select('id, user_id, work_date, status, notes')
      .eq('farm_id', farm.id)
      .order('work_date', { ascending: false })
      .limit(200),
    supabase
      .from('team_tasks')
      .select(
        'id, assigned_to, animal_id, title, category, details, due_date, priority, status, done_at, done_note, completed_at'
      )
      .eq('farm_id', farm.id)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('team_salary_payments')
      .select('id, user_id, pay_month, amount, pay_type, pay_date, notes')
      .eq('farm_id', farm.id)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('farm_activity_logs')
      .select('id, summary, created_at')
      .eq('farm_id', farm.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('livestock_master')
      .select('id, tag_id, species')
      .eq('farm_id', farm.id)
      .order('tag_id', { ascending: true }),
  ])

  const currentUserFullName = (user as any)?.user_metadata?.full_name as string | undefined
  const members: TeamMemberRow[] = (rawMembers || []).map((m: any) => {
    const isCurrentUser = Boolean(m.user_id && m.user_id === user.id)
    const resolvedEmail =
      m.invited_email || (isCurrentUser && user.email) || 'Pending Email'
    const resolvedName =
      (isCurrentUser && currentUserFullName) ||
      (resolvedEmail.includes('@') ? resolvedEmail.split('@')[0] : 'Team Member')

    return {
      id: m.id,
      user_id: m.user_id || null,
      invited_email: m.invited_email || null,
      name: resolvedName,
      email: resolvedEmail,
      role: m.role === 'admin' ? 'admin' : 'staff',
      status: m.status || 'active',
      job_title: m.job_title || null,
      monthly_salary: Number(m.monthly_salary) || 0,
      daily_wage: Number(m.daily_wage) || 0,
      phone: m.phone || null,
      joined_at: m.joined_at || m.invited_at || null,
    }
  })

  if (!members.some((m) => m.user_id === user.id)) {
    members.unshift({
      id: 'owner-' + user.id,
      user_id: user.id,
      invited_email: user.email || null,
      name: currentUserFullName || 'Farm Owner',
      email: user.email || '',
      role: 'admin',
      status: 'active',
      job_title: 'Owner',
      monthly_salary: 0,
      daily_wage: 0,
      phone: null,
      joined_at: null,
    })
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
              <span className="text-xs font-semibold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                RBAC Access Control
              </span>
            </div>
            <h1 className="text-3xl font-bold text-slate-900 tracking-tight mt-1">
              Farm Team & Staff Management
            </h1>
            <p className="text-sm text-slate-500">
              Manage staff roles, salaries, attendance, tasks, and audit logs for {farm.farm_name}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/dashboard"
              className="px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 font-medium rounded-xl border border-slate-200 shadow-sm transition text-sm"
            >
              ← Back to Dashboard
            </Link>
            <Link
              href="/animals"
              className="px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 font-medium rounded-xl border border-slate-200 shadow-sm transition text-sm"
            >
              ← Back to Livestock
            </Link>
          </div>
        </div>

        {/* Feedback Banners */}
        {statusMsg && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-sm flex justify-between items-center">
            <span>
              <strong>Success:</strong> {statusMsg}
            </span>
            <Link href="/team" className="font-bold px-2">
              ×
            </Link>
          </div>
        )}
        {errorMsg && (
          <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-2xl text-sm flex justify-between items-center">
            <span>
              <strong>Error:</strong> {errorMsg}
            </span>
            <Link href="/team" className="font-bold px-2">
              ×
            </Link>
          </div>
        )}

        <TeamClient
          farmId={farm.id}
          currentUserId={user.id}
          currentMonth={currentMonth}
          todayStr={todayStr}
          members={members}
          attendance={(rawAttendance || []) as AttendanceRow[]}
          tasks={(rawTasks || []) as TaskRow[]}
          salaryPayments={(rawSalaries || []) as SalaryPaymentRow[]}
          activityLogs={(rawLogs || []) as ActivityLogRow[]}
          animals={(rawAnimals || []) as AnimalOption[]}
          actions={{
            saveMember,
            updateMemberInline,
            removeMember,
            resendInvite,
            paySalary,
            markAttendance,
            createTask,
            editTask,
            deleteTask,
            updateTaskStatus,
          }}
        />
      </div>
    </div>
  )
}