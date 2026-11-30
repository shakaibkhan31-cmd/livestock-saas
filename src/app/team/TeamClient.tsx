'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { createClient } from '@/utils/supabase/client'

export interface TeamMemberRow {
  id: string
  user_id: string | null
  invited_email: string | null
  name: string
  email: string
  role: 'admin' | 'staff'
  status: 'active' | 'invited' | 'suspended' | 'left'
  job_title: string | null
  monthly_salary: number
  daily_wage: number
  phone: string | null
  joined_at: string | null
}

export interface AttendanceRow {
  id: string
  user_id: string
  work_date: string
  status: 'present' | 'absent' | 'half_day' | 'leave'
  notes: string | null
}

export interface TaskRow {
  id: string
  assigned_to: string
  animal_id: string | null
  title: string
  category?: string | null
  details: string | null
  due_date: string | null
  priority: 'low' | 'normal' | 'high'
  status: 'pending' | 'in_progress' | 'done' | 'cancelled'
  done_at?: string | null
  done_note?: string | null
  completed_at: string | null
}

export interface SalaryPaymentRow {
  id: string
  user_id: string
  pay_month: string
  amount: number
  pay_type: 'salary' | 'advance' | 'bonus' | 'deduction'
  pay_date: string
  notes: string | null
}

export interface ActivityLogRow {
  id: string
  summary: string
  created_at: string
}

export interface AnimalOption {
  id: string
  tag_id: string
  species: string | null
}

interface TeamClientProps {
  farmId: string
  currentUserId: string
  currentMonth: string
  todayStr: string
  members: TeamMemberRow[]
  attendance: AttendanceRow[]
  tasks: TaskRow[]
  salaryPayments: SalaryPaymentRow[]
  activityLogs: ActivityLogRow[]
  animals: AnimalOption[]
  actions: {
    saveMember: (formData: FormData) => Promise<void>
    updateMemberInline: (formData: FormData) => Promise<void>
    removeMember: (formData: FormData) => Promise<void>
    resendInvite: (formData: FormData) => Promise<void>
    paySalary: (formData: FormData) => Promise<void>
    markAttendance: (formData: FormData) => Promise<void>
    createTask: (formData: FormData) => Promise<void>
    editTask: (formData: FormData) => Promise<void>
    deleteTask: (formData: FormData) => Promise<void>
    updateTaskStatus: (formData: FormData) => Promise<void>
  }
}

const JOB_TITLES = ['Feeder', 'Milker', 'Manager', 'Vet Helper', 'Other']
const TASK_CATEGORIES = ['Feeding', 'Cleaning', 'Health', 'General']

export default function TeamClient({
  farmId,
  currentUserId,
  currentMonth,
  todayStr,
  members,
  attendance,
  tasks,
  salaryPayments,
  activityLogs,
  animals,
  actions,
}: TeamClientProps) {
  const [activeTab, setActiveTab] = useState<'members' | 'salary' | 'attendance' | 'tasks' | 'audit'>('members')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'admin' | 'staff' | 'active' | 'invited' | 'suspended'>('all')
  const [formKey, setFormKey] = useState(0)
  const [isPending, startTransition] = useTransition()

  // Form states for Add/Invite Member
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'staff' | 'admin'>('staff')
  const [jobTitle, setJobTitle] = useState('Feeder')
  const [monthlySalary, setMonthlySalary] = useState('0')
  const [dailyWage, setDailyWage] = useState('0')
  const [phone, setPhone] = useState('')

  // Salary pay modal/panel state
  const [payUserId, setPayUserId] = useState<string>(members.find((m) => m.user_id)?.user_id || '')
  const [payMonth, setPayMonth] = useState(currentMonth)
  const [payType, setPayType] = useState<'salary' | 'advance' | 'bonus' | 'deduction'>('salary')
  const [payAmount, setPayAmount] = useState<string>(
    String(members.find((m) => m.user_id)?.monthly_salary || '')
  )
  const [payNotes, setPayNotes] = useState('')

  // Attendance state
  const [workDate, setWorkDate] = useState(todayStr)

  // Task create state
  const [taskTitle, setTaskTitle] = useState('')
  const [taskCategory, setTaskCategory] = useState('Feeding')
  const [taskAssignee, setTaskAssignee] = useState(members.find((m) => m.user_id)?.user_id || '')
  const [taskAnimalId, setTaskAnimalId] = useState('')
  const [taskDueDate, setTaskDueDate] = useState(todayStr)
  const [taskPriority, setTaskPriority] = useState<'low' | 'normal' | 'high'>('normal')

  // Task edit state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editCategory, setEditCategory] = useState('General')
  const [editAssignee, setEditAssignee] = useState('')
  const [editDueDate, setEditDueDate] = useState('')
  const [editPriority, setEditPriority] = useState<'low' | 'normal' | 'high'>('normal')

  // Live tasks + Supabase Realtime
  const [liveTasks, setLiveTasks] = useState<TaskRow[]>(tasks)

  useEffect(() => {
    setLiveTasks(tasks)
  }, [tasks])

  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel(`admin-team-tasks-${farmId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'team_tasks',
          filter: `farm_id=eq.${farmId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id
            if (deletedId) {
              setLiveTasks((prev) => prev.filter((item) => item.id !== deletedId))
            }
            return
          }
          const incoming = payload.new as TaskRow
          setLiveTasks((prev) => {
            const exists = prev.some((item) => item.id === incoming.id)
            if (!exists) return [incoming, ...prev]
            return prev.map((item) => (item.id === incoming.id ? incoming : item))
          })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [farmId])

  const adminCount = members.filter((m) => m.role === 'admin' && m.status !== 'left').length
  const staffCount = members.filter((m) => m.role === 'staff' && m.status !== 'left').length

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return members.filter((m) => {
      const matchesQuery =
        !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
      if (!matchesQuery) return false
      if (filter === 'all') return true
      if (filter === 'admin' || filter === 'staff') return m.role === filter
      return m.status === filter
    })
  }, [members, search, filter])

  const memberNameById = (uid: string | null) => {
    if (!uid) return 'Invited Staff'
    return members.find((m) => m.user_id === uid)?.name || 'Team Member'
  }

  const startEditingTask = (t: TaskRow) => {
    setEditingTaskId(t.id)
    setEditTitle(t.title)
    setEditCategory(t.category || 'General')
    setEditAssignee(t.assigned_to)
    setEditDueDate(t.due_date || '')
    setEditPriority(t.priority || 'normal')
  }

  const handleSelectSalaryMember = (uid: string) => {
    setPayUserId(uid)
    const found = members.find((m) => m.user_id === uid)
    if (found && payType === 'salary') {
      const monthAtt = attendance.filter(
        (a) => a.user_id === uid && a.work_date.startsWith(payMonth)
      )
      const presentDays = monthAtt.filter((a) => a.status === 'present').length
      const halfDays = monthAtt.filter((a) => a.status === 'half_day').length
      const autoDaily =
        Number(found.daily_wage) > 0
          ? Math.round((presentDays + halfDays * 0.5) * Number(found.daily_wage))
          : 0
      setPayAmount(String(found.monthly_salary > 0 ? found.monthly_salary : autoDaily))
    }
  }

  const runAction = (actionFn: (fd: FormData) => Promise<void>, fd: FormData, resetAddForm = false) => {
    startTransition(async () => {
      await actionFn(fd)
      if (resetAddForm) {
        setEmail('')
        setRole('staff')
        setJobTitle('Feeder')
        setMonthlySalary('0')
        setDailyWage('0')
        setPhone('')
        setFormKey((k) => k + 1)
      }
    })
  }

  return (
    <div className="space-y-6">
      {/* Top 3 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500 uppercase">Total Members</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{members.length}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-emerald-700 uppercase">Admins</p>
          <p className="text-2xl font-bold text-emerald-800 mt-1">{adminCount}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-amber-700 uppercase">Staff</p>
          <p className="text-2xl font-bold text-amber-800 mt-1">{staffCount}</p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['members', '👥 Team & Invite'],
            ['salary', '💰 Salary & Wallet'],
            ['attendance', '🕒 Attendance'],
            ['tasks', '✅ Tasks'],
            ['audit', '📜 Audit Log'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
              activeTab === key
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: TEAM MEMBERS + INVITE FORM */}
      {activeTab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3 justify-between">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name or email..."
                className="px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 w-full sm:w-64"
              />
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as any)}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium text-slate-800"
              >
                <option value="all">All</option>
                <option value="admin">Admin</option>
                <option value="staff">Staff</option>
                <option value="active">Active</option>
                <option value="invited">Invited (Pending)</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>

            {filteredMembers.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-slate-600">
                  Abhi koi team member nahi hai. Neeche se pehla member invite karo.
                </p>
                <button
                  type="button"
                  onClick={() => document.getElementById('invite-email-input')?.focus()}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold cursor-pointer"
                >
                  + Invite Member
                </button>
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-100 text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-3 text-left font-semibold">Name</th>
                        <th className="px-3 py-3 text-left font-semibold">Email</th>
                        <th className="px-3 py-3 text-left font-semibold">Role</th>
                        <th className="px-3 py-3 text-left font-semibold">Job Title</th>
                        <th className="px-3 py-3 text-left font-semibold">Salary / Wage</th>
                        <th className="px-3 py-3 text-left font-semibold">Status</th>
                        <th className="px-3 py-3 text-left font-semibold">Joined</th>
                        <th className="px-3 py-3 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredMembers.map((m) => {
                        const isSelf = Boolean(m.user_id && m.user_id === currentUserId)
                        const paidThisMonth =
                          m.user_id &&
                          salaryPayments.some(
                            (sp) =>
                              sp.user_id === m.user_id &&
                              sp.pay_month === currentMonth &&
                              sp.pay_type === 'salary'
                          )
                        return (
                          <tr key={m.id} className="hover:bg-slate-50">
                            <td className="px-3 py-3 font-semibold text-slate-900">
                              {m.name}
                              {m.user_id && (
                                <span
                                  className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    paidThisMonth
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {paidThisMonth ? 'Paid' : 'Pending'}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-slate-600">{m.email}</td>
                            <td className="px-3 py-3">
                              <form
                                action={(fd) => runAction(actions.updateMemberInline, fd)}
                                className="inline"
                              >
                                <input type="hidden" name="memberId" value={m.id} />
                                <input type="hidden" name="status" value={m.status} />
                                <select
                                  name="role"
                                  defaultValue={m.role}
                                  disabled={isPending || isSelf}
                                  onChange={(e) => {
                                    const nextRole = e.target.value
                                    if (
                                      window.confirm(
                                        `${m.name} ka role "${nextRole}" karna chahte hain?`
                                      )
                                    ) {
                                      e.currentTarget.form?.requestSubmit()
                                    } else {
                                      e.currentTarget.value = m.role
                                    }
                                  }}
                                  className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-slate-800 font-semibold"
                                >
                                  <option value="staff">Staff</option>
                                  <option value="admin">Admin</option>
                                </select>
                              </form>
                            </td>
                            <td className="px-3 py-3 text-slate-700">{m.job_title || '—'}</td>
                            <td className="px-3 py-3 text-slate-700">
                              {m.monthly_salary > 0
                                ? `Rs. ${m.monthly_salary.toLocaleString('en-US')}/mo`
                                : m.daily_wage > 0
                                ? `Rs. ${m.daily_wage.toLocaleString('en-US')}/day`
                                : '—'}
                            </td>
                            <td className="px-3 py-3">
                              {m.status === 'invited' ? (
                                <span className="px-2 py-1 rounded bg-sky-50 text-sky-700 border border-sky-200 font-semibold">
                                  Invited (Pending)
                                </span>
                              ) : (
                                <form
                                  action={(fd) => runAction(actions.updateMemberInline, fd)}
                                  className="inline"
                                >
                                  <input type="hidden" name="memberId" value={m.id} />
                                  <input type="hidden" name="role" value={m.role} />
                                  <select
                                    name="status"
                                    defaultValue={m.status === 'suspended' ? 'suspended' : 'active'}
                                    disabled={isPending || isSelf}
                                    onChange={(e) => {
                                      const nextStatus = e.target.value
                                      if (
                                        window.confirm(
                                          `${m.name} ka status "${nextStatus}" karna chahte hain?`
                                        )
                                      ) {
                                        e.currentTarget.form?.requestSubmit()
                                      } else {
                                        e.currentTarget.value =
                                          m.status === 'suspended' ? 'suspended' : 'active'
                                      }
                                    }}
                                    className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-slate-800 font-semibold"
                                  >
                                    <option value="active">Active</option>
                                    <option value="suspended">Suspended</option>
                                  </select>
                                </form>
                              )}
                            </td>
                            <td className="px-3 py-3 text-slate-500">
                              {m.joined_at ? m.joined_at.slice(0, 10) : '—'}
                            </td>
                            <td className="px-3 py-3 text-right space-x-1 whitespace-nowrap">
                              {m.status === 'invited' && (
                                <form
                                  action={(fd) => runAction(actions.resendInvite, fd)}
                                  className="inline-block"
                                >
                                  <input type="hidden" name="memberId" value={m.id} />
                                  <button
                                    type="submit"
                                    disabled={isPending}
                                    className="px-2 py-1 rounded-lg text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 font-medium cursor-pointer"
                                  >
                                    {isPending ? 'Sending...' : 'Resend Invite'}
                                  </button>
                                </form>
                              )}
                              {isSelf ? (
                                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-semibold text-xs">
                                  You (Admin)
                                </span>
                              ) : (
                                <form
                                  action={(fd) => runAction(actions.removeMember, fd)}
                                  className="inline-block"
                                  onSubmit={(e) => {
                                    if (!window.confirm('Kya aap waqai Remove karna chahte hain?')) {
                                      e.preventDefault()
                                    }
                                  }}
                                >
                                  <input type="hidden" name="memberId" value={m.id} />
                                  <button
                                    type="submit"
                                    disabled={isPending}
                                    className="px-2.5 py-1 rounded-lg text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 font-medium cursor-pointer"
                                  >
                                    {isPending ? 'Saving...' : 'Remove'}
                                  </button>
                                </form>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {filteredMembers.map((m) => {
                    const isSelf = Boolean(m.user_id && m.user_id === currentUserId)
                    return (
                      <div key={m.id} className="p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-slate-900">{m.name}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold uppercase">
                            {m.status === 'invited'
                              ? 'Invited (Pending)'
                              : `${m.role} · ${m.status}`}
                          </span>
                        </div>
                        <p className="text-slate-600">{m.email}</p>
                        <p className="text-slate-700">
                          Job: <strong>{m.job_title || '—'}</strong> · Pay:{' '}
                          <strong>
                            {m.monthly_salary > 0
                              ? `Rs. ${m.monthly_salary.toLocaleString('en-US')}/mo`
                              : m.daily_wage > 0
                              ? `Rs. ${m.daily_wage.toLocaleString('en-US')}/day`
                              : '—'}
                          </strong>
                        </p>
                        <div className="pt-1 flex items-center gap-2">
                          {isSelf ? (
                            <span className="px-3 py-1 rounded-lg bg-slate-100 text-slate-600 font-semibold">
                              You (Admin)
                            </span>
                          ) : (
                            <form
                              action={(fd) => runAction(actions.removeMember, fd)}
                              onSubmit={(e) => {
                                if (!window.confirm('Kya aap waqai Remove karna chahte hain?')) {
                                  e.preventDefault()
                                }
                              }}
                            >
                              <input type="hidden" name="memberId" value={m.id} />
                              <button
                                type="submit"
                                disabled={isPending}
                                className="px-3 py-1 rounded-lg text-rose-700 bg-rose-50 border border-rose-200 font-semibold"
                              >
                                {isPending ? 'Saving...' : 'Remove'}
                              </button>
                            </form>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 h-fit">
            <h2 className="text-base font-bold text-slate-900">Invite / Add Team Member</h2>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">
              Email daalen — user maujood ho to direct add/update hoga, warna Pending Invite banega.
            </p>

            <form
              key={formKey}
              action={(fd) => runAction(actions.saveMember, fd, true)}
              className="space-y-3.5 text-sm"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
                <input
                  id="invite-email-input"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@baabaashed.com"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role *</label>
                <select
                  name="role"
                  value={role}
                  onChange={(e) => setRole(e.target.value === 'admin' ? 'admin' : 'staff')}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-semibold text-slate-900"
                >
                  <option value="staff">staff</option>
                  <option value="admin">admin</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Job Title</label>
                <select
                  name="job_title"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                >
                  {JOB_TITLES.map((jt) => (
                    <option key={jt} value={jt}>
                      {jt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Monthly Salary (Rs.)
                  </label>
                  <input
                    name="monthly_salary"
                    type="number"
                    min="0"
                    step="1"
                    value={monthlySalary}
                    onChange={(e) => setMonthlySalary(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Daily Wage (Rs.)
                  </label>
                  <input
                    name="daily_wage"
                    type="number"
                    min="0"
                    step="1"
                    value={dailyWage}
                    onChange={(e) => setDailyWage(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Phone (optional)
                </label>
                <input
                  name="phone"
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="03001234567"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                />
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl font-semibold text-sm shadow-sm cursor-pointer"
              >
                {isPending ? 'Saving...' : 'Invite / Save Member'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: SALARY / WAGE MANAGEMENT (Wallet Linked) */}
      {activeTab === 'salary' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 h-fit space-y-3.5">
            <h2 className="text-base font-bold text-slate-900">Pay Salary / Advance / Bonus</h2>
            <p className="text-xs text-slate-500">
              Operating Cash wallet se automatically paisa deduct hoga. Same month + user + salary duplicate nahi hoga.
            </p>
            <form
              action={(fd) => runAction(actions.paySalary, fd)}
              className="space-y-3 text-sm"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Member</label>
                <select
                  name="user_id"
                  value={payUserId}
                  onChange={(e) => handleSelectSalaryMember(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {members
                    .filter((m) => Boolean(m.user_id))
                    .map((m) => (
                      <option key={m.id} value={m.user_id!}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Month</label>
                  <input
                    name="pay_month"
                    type="month"
                    value={payMonth}
                    onChange={(e) => setPayMonth(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                  <select
                    name="pay_type"
                    value={payType}
                    onChange={(e) => setPayType(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                  >
                    <option value="salary">salary</option>
                    <option value="advance">advance</option>
                    <option value="bonus">bonus</option>
                    <option value="deduction">deduction</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Amount (Rs.)
                </label>
                <input
                  name="amount"
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <input
                  name="notes"
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Optional note"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <button
                type="submit"
                disabled={isPending}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold cursor-pointer"
              >
                {isPending ? 'Saving...' : 'Pay Salary'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
            <h3 className="font-bold text-slate-900 text-sm">Recent Salary & Wage Payments</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {salaryPayments.map((sp) => (
                <div key={sp.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {memberNameById(sp.user_id)} · <span className="uppercase">{sp.pay_type}</span> ({sp.pay_month})
                    </p>
                    <p className="text-slate-500">{sp.notes || `Paid on ${sp.pay_date}`}</p>
                  </div>
                  <span className="font-bold text-emerald-700">
                    Rs. {Number(sp.amount).toLocaleString('en-US')}
                  </span>
                </div>
              ))}
              {salaryPayments.length === 0 && (
                <p className="text-slate-400 py-6 text-center">Abhi koi salary payment record nahi hai.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ATTENDANCE + MONTHLY SUMMARY */}
      {activeTab === 'attendance' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">Daily Attendance & Monthly Summary</h2>
            <input
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-sm"
            />
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {members
              .filter((m) => Boolean(m.user_id))
              .map((m) => {
                const uid = m.user_id!
                const monthRows = attendance.filter(
                  (a) => a.user_id === uid && a.work_date.startsWith(currentMonth)
                )
                const present = monthRows.filter((a) => a.status === 'present').length
                const absent = monthRows.filter((a) => a.status === 'absent').length
                const leave = monthRows.filter((a) => a.status === 'leave').length
                const autoCalcSalary =
                  m.daily_wage > 0 ? Math.round(present * m.daily_wage) : m.monthly_salary

                return (
                  <div
                    key={m.id}
                    className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="font-bold text-slate-900 text-sm">{m.name}</p>
                      <p className="text-slate-600">
                        Present: <strong>{present}</strong>, Absent: <strong>{absent}</strong>, Leave:{' '}
                        <strong>{leave}</strong> · Est. Pay:{' '}
                        <strong>Rs. {autoCalcSalary.toLocaleString('en-US')}</strong>
                      </p>
                    </div>
                    <form
                      action={(fd) => runAction(actions.markAttendance, fd)}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="user_id" value={uid} />
                      <input type="hidden" name="work_date" value={workDate} />
                      <select
                        name="status"
                        defaultValue="present"
                        className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-xl font-medium"
                      >
                        <option value="present">present</option>
                        <option value="absent">absent</option>
                        <option value="half_day">half_day</option>
                        <option value="leave">leave</option>
                      </select>
                      <button
                        type="submit"
                        disabled={isPending}
                        className="px-3 py-1.5 bg-indigo-600 text-white rounded-xl font-semibold cursor-pointer"
                      >
                        {isPending ? 'Saving...' : 'Mark'}
                      </button>
                    </form>
                  </div>
                )
              })}
          </div>
        </div>
      )}

      {/* TAB 4: TASK ASSIGNMENT & MONITORING */}
      {activeTab === 'tasks' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 h-fit space-y-3">
            <h2 className="text-base font-bold text-slate-900">Assign Task (1 Staff)</h2>
            <p className="text-xs text-slate-500">
              Har task 1 staff ko assign hoga taake maloom rahe kis ne kiya aur kis ne nahi.
            </p>
            <form action={(fd) => runAction(actions.createTask, fd)} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Task Title *</label>
                <input
                  name="title"
                  type="text"
                  required
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="G-04 ko Feed do"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  name="category"
                  value={taskCategory}
                  onChange={(e) => setTaskCategory(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {TASK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Assign To</label>
                <select
                  name="assigned_to"
                  value={taskAssignee}
                  onChange={(e) => setTaskAssignee(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {members
                    .filter((m) => Boolean(m.user_id))
                    .map((m) => (
                      <option key={m.id} value={m.user_id!}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Animal (optional)
                </label>
                <select
                  name="animal_id"
                  value={taskAnimalId}
                  onChange={(e) => setTaskAnimalId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value="">None</option>
                  {animals.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.tag_id} ({a.species || 'Animal'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Due Date</label>
                  <input
                    name="due_date"
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    name="priority"
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                  >
                    <option value="low">low</option>
                    <option value="normal">normal</option>
                    <option value="high">high (Urgent)</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={isPending}
                className="w-full py-2.5 bg-indigo-600 text-white rounded-xl font-semibold cursor-pointer"
              >
                {isPending ? 'Saving...' : 'Assign Task'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
            <h3 className="font-bold text-slate-900 text-sm">Sab Staff Ke Tasks (Live Status)</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {liveTasks.map((t) => {
                const isDone = t.status === 'done'
                const isLate = !isDone && Boolean(t.due_date) && String(t.due_date) < todayStr
                const isEditing = editingTaskId === t.id

                return (
                  <div
                    key={t.id}
                    className={`py-3 space-y-2.5 ${isLate ? 'text-red-700' : ''}`}
                  >
                    {isEditing ? (
                      <form
                        action={(fd) => {
                          setEditingTaskId(null)
                          runAction(actions.editTask, fd)
                        }}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs"
                      >
                        <input type="hidden" name="taskId" value={t.id} />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            name="title"
                            type="text"
                            required
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
                          />
                          <select
                            name="category"
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
                          >
                            {TASK_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <select
                            name="assigned_to"
                            value={editAssignee}
                            onChange={(e) => setEditAssignee(e.target.value)}
                            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
                          >
                            {members
                              .filter((m) => Boolean(m.user_id))
                              .map((m) => (
                                <option key={m.id} value={m.user_id!}>
                                  {m.name}
                                </option>
                              ))}
                          </select>
                          <input
                            name="due_date"
                            type="date"
                            value={editDueDate}
                            onChange={(e) => setEditDueDate(e.target.value)}
                            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
                          />
                          <select
                            name="priority"
                            value={editPriority}
                            onChange={(e) => setEditPriority(e.target.value as any)}
                            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
                          >
                            <option value="low">low</option>
                            <option value="normal">normal</option>
                            <option value="high">high</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={isPending}
                            className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-semibold cursor-pointer"
                          >
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTaskId(null)}
                            className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {t.priority === 'high' && (
                              <span className="px-1.5 py-0.5 bg-red-600 text-white rounded text-[10px] font-bold">
                                URGENT
                              </span>
                            )}
                            {isLate && (
                              <span className="px-1.5 py-0.5 bg-red-100 text-red-700 border border-red-300 rounded text-[10px] font-bold">
                                Late
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                isDone
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isDone ? 'Done' : 'Pending'}
                            </span>
                            <p
                              className={`font-bold text-sm ${
                                isLate ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {t.title}
                            </p>
                          </div>
                          <p className={isLate ? 'text-red-600' : 'text-slate-500'}>
                            Staff: <strong>{memberNameById(t.assigned_to)}</strong> · Category:{' '}
                            <strong>{t.category || 'General'}</strong> · Due: {t.due_date || '—'}
                          </p>
                          {t.done_note && (
                            <p className="text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                              Staff Note: {t.done_note}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <form action={(fd) => runAction(actions.updateTaskStatus, fd)}>
                            <input type="hidden" name="taskId" value={t.id} />
                            <input
                              type="hidden"
                              name="status"
                              value={isDone ? 'pending' : 'done'}
                            />
                            <button
                              type="submit"
                              disabled={isPending}
                              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                                isDone
                                  ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
                              }`}
                            >
                              {isDone ? 'Reopen' : 'Mark Done'}
                            </button>
                          </form>

                          <button
                            type="button"
                            onClick={() => startEditingTask(t)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 font-semibold cursor-pointer"
                          >
                            Edit
                          </button>

                          <form
                            action={(fd) => runAction(actions.deleteTask, fd)}
                            onSubmit={(e) => {
                              if (!window.confirm('Yeh task delete karna hai?')) {
                                e.preventDefault()
                              }
                            }}
                          >
                            <input type="hidden" name="taskId" value={t.id} />
                            <button
                              type="submit"
                              disabled={isPending}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 font-semibold cursor-pointer"
                            >
                              Delete
                            </button>
                          </form>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
              {liveTasks.length === 0 && (
                <p className="text-slate-400 py-6 text-center">Abhi koi task assign nahi hua.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT LOG */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2.5">
          <h2 className="text-base font-bold text-slate-900">Team & Salary Audit Log</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {activityLogs.map((log) => (
              <div key={log.id} className="py-2 flex items-center justify-between gap-4">
                <span className="text-slate-800 font-medium">{log.summary}</span>
                <span className="text-slate-400 whitespace-nowrap">
                  {new Date(log.created_at).toLocaleString('en-PK', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
            {activityLogs.length === 0 && (
              <p className="text-slate-400 py-6 text-center">Abhi koi activity log darj nahi hai.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}