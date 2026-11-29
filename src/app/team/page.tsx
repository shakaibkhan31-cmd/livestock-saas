import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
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

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function sanitizeRole(raw: unknown): 'admin' | 'staff' {
  return raw === 'admin' ? 'admin' : 'staff'
}

function isNextRedirect(err: unknown): boolean {
  const digest = (err as { digest?: string } | null)?.digest
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')
}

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
      .select('id, assigned_to, animal_id, title, details, due_date, priority, status, completed_at')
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

  const members: TeamMemberRow[] = (rawMembers || []).map((m: any) => {
    const isCurrentUser = Boolean(m.user_id && m.user_id === user.id)
    const resolvedEmail =
      m.invited_email || (isCurrentUser && user.email) || 'Pending Email'
    const resolvedName =
      (isCurrentUser && user.user_metadata?.full_name) ||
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
      name: user.user_metadata?.full_name || 'Farm Owner',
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

  const writeAudit = async (dbClient: any, actorId: string, actionType: string, summary: string) => {
    try {
      await dbClient.from('farm_activity_logs').insert([
        {
          farm_id: farm.id,
          actor_user_id: actorId,
          action_type: actionType,
          summary,
        },
      ])
    } catch {
      // Do not crash main action if audit log table/policy is unavailable
    }
  }

  const verifyAdminAction = async () => {
    const authCtx = await getUserFarmAndRole()
    if (!authCtx.user) return { ok: false as const, redirectTo: '/login' }
    if (authCtx.isSuspended) {
      return {
        ok: false as const,
        redirectTo:
          '/suspended?error=' +
          encodeURIComponent('Aapka account is farm se Suspended hai. Admin se rabta karein.'),
      }
    }
    if (!authCtx.farm || authCtx.farm.id !== farm.id) {
      return {
        ok: false as const,
        redirectTo: '/animals?error=' + encodeURIComponent('Access Denied'),
      }
    }
    if (authCtx.role !== 'admin') {
      return {
        ok: false as const,
        redirectTo: '/animals?error=' + encodeURIComponent('Access Denied: Admin only.'),
      }
    }
    return { ok: true as const, currentUser: authCtx.user }
  }

  const saveMember = async (formData: FormData) => {
    'use server'
    let redirectTarget = '/team?msg=' + encodeURIComponent('Team member saved.')

    try {
      const gate = await verifyAdminAction()
      if (!gate.ok) {
        redirectTarget = gate.redirectTo
        return redirect(redirectTarget)
      }

      const email = ((formData.get('email') as string) || '').trim().toLowerCase()
      if (!email || !EMAIL_REGEX.test(email)) {
        redirectTarget = '/team?error=' + encodeURIComponent('Valid email daalo.')
        return redirect(redirectTarget)
      }
      if (gate.currentUser.email && email === gate.currentUser.email.toLowerCase()) {
        redirectTarget =
          '/team?error=' + encodeURIComponent('Aap khud ka email add nahi kar sakte.')
        return redirect(redirectTarget)
      }

      const memberRole = sanitizeRole(formData.get('role'))
      const jobTitle = ((formData.get('job_title') as string) || 'Feeder').trim()
      const monthlySalary = Math.max(0, Number(formData.get('monthly_salary')) || 0)
      const dailyWage = Math.max(0, Number(formData.get('daily_wage')) || 0)
      const phone = ((formData.get('phone') as string) || '').trim() || null

      if (monthlySalary <= 0 && dailyWage <= 0) {
        redirectTarget =
          '/team?error=' +
          encodeURIComponent('Monthly Salary ya Daily Wage me se kam az kam aik daalo.')
        return redirect(redirectTarget)
      }

      const supabaseClient = await createClient()

      let matchedProfileId: string | null = null
      try {
        const { data: matchedProfile } = await supabaseClient
          .from('profiles')
          .select('id, email')
          .ilike('email', email)
          .limit(1)

        if (matchedProfile && matchedProfile.length > 0) {
          matchedProfileId = matchedProfile[0].id
        }
      } catch {
        matchedProfileId = null
      }

      const { data: pendingRows } = await supabaseClient
        .from('farm_users')
        .select('id, role')
        .eq('farm_id', farm.id)
        .ilike('invited_email', email)
        .eq('status', 'invited')
        .limit(1)

      const pendingInviteRow = pendingRows?.[0] || null

      if (matchedProfileId) {
        const { data: existingRows } = await supabaseClient
          .from('farm_users')
          .select('id, role')
          .eq('farm_id', farm.id)
          .eq('user_id', matchedProfileId)
          .limit(1)

        const targetRow = existingRows?.[0] || pendingInviteRow

        if (targetRow) {
          if (targetRow.role === 'admin' && memberRole !== 'admin') {
            if (matchedProfileId === gate.currentUser.id) {
              redirectTarget =
                '/team?error=' + encodeURIComponent('Aap khud ko staff demote nahi kar sakte.')
              return redirect(redirectTarget)
            }
            const { count } = await supabaseClient
              .from('farm_users')
              .select('id', { count: 'exact', head: true })
              .eq('farm_id', farm.id)
              .eq('role', 'admin')
              .eq('status', 'active')

            if ((count || 0) <= 1) {
              redirectTarget =
                '/team?error=' +
                encodeURIComponent(
                  'Aakhri Admin ko demote nahi kar sakte. Pehle kisi aur ko Admin banao.'
                )
              return redirect(redirectTarget)
            }
          }

          const { error: updErr } = await supabaseClient
            .from('farm_users')
            .update({
              user_id: matchedProfileId,
              invited_email: email,
              role: memberRole,
              status: 'active',
              joined_at: new Date().toISOString(),
              job_title: jobTitle,
              monthly_salary: monthlySalary,
              daily_wage: dailyWage,
              phone,
            })
            .eq('id', targetRow.id)
            .eq('farm_id', farm.id)

          if (updErr) {
            redirectTarget = '/team?error=' + encodeURIComponent(updErr.message)
            return redirect(redirectTarget)
          }
          await writeAudit(
            supabaseClient,
            gate.currentUser.id,
            'role_update',
            `Admin ${gate.currentUser.email || 'Admin'} ne ${email} ko ${memberRole} update/activate kiya`
          )
          redirectTarget = '/team?msg=' + encodeURIComponent('Team member updated successfully.')
          return redirect(redirectTarget)
        }

        const { error: insErr } = await supabaseClient.from('farm_users').insert([
          {
            farm_id: farm.id,
            user_id: matchedProfileId,
            invited_email: email,
            role: memberRole,
            status: 'active',
            joined_at: new Date().toISOString(),
            invited_by: gate.currentUser.id,
            job_title: jobTitle,
            monthly_salary: monthlySalary,
            daily_wage: dailyWage,
            phone,
          },
        ])

        if (insErr) {
          redirectTarget = '/team?error=' + encodeURIComponent(insErr.message)
          return redirect(redirectTarget)
        }
        await writeAudit(
          supabaseClient,
          gate.currentUser.id,
          'member_add',
          `Admin ${gate.currentUser.email || 'Admin'} ne ${email} ko ${memberRole} add kiya`
        )
        redirectTarget = '/team?msg=' + encodeURIComponent('Team member added successfully.')
        return redirect(redirectTarget)
      }

      try {
        if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
          const adminClient = createAdminClient()
          await adminClient.auth.admin.inviteUserByEmail(email, {
            data: { invited_farm_id: farm.id, invited_role: memberRole },
          })
        }
      } catch {
        // Fallback gracefully if SMTP/admin invite is not configured
      }

      if (pendingInviteRow) {
        const { error: updPendingErr } = await supabaseClient
          .from('farm_users')
          .update({
            role: memberRole,
            job_title: jobTitle,
            monthly_salary: monthlySalary,
            daily_wage: dailyWage,
            phone,
            invited_at: new Date().toISOString(),
            invited_by: gate.currentUser.id,
          })
          .eq('id', pendingInviteRow.id)
          .eq('farm_id', farm.id)

        if (updPendingErr) {
          redirectTarget = '/team?error=' + encodeURIComponent(updPendingErr.message)
          return redirect(redirectTarget)
        }
        await writeAudit(
          supabaseClient,
          gate.currentUser.id,
          'member_invite_resend',
          `Admin ${gate.currentUser.email || 'Admin'} ne ${email} ka pending invite update/resend kiya`
        )
        redirectTarget = '/team?msg=' + encodeURIComponent('Invite updated / resent.')
        return redirect(redirectTarget)
      }

      const { error: inviteErr } = await supabaseClient.from('farm_users').insert([
        {
          farm_id: farm.id,
          user_id: null,
          invited_email: email,
          role: memberRole,
          status: 'invited',
          invited_at: new Date().toISOString(),
          invited_by: gate.currentUser.id,
          job_title: jobTitle,
          monthly_salary: monthlySalary,
          daily_wage: dailyWage,
          phone,
        },
      ])

      if (inviteErr) {
        redirectTarget = '/team?error=' + encodeURIComponent(inviteErr.message)
        return redirect(redirectTarget)
      }
      await writeAudit(
        supabaseClient,
        gate.currentUser.id,
        'member_invite',
        `Admin ${gate.currentUser.email || 'Admin'} ne ${email} ko ${memberRole} invite bheja`
      )
      redirectTarget =
        '/team?msg=' +
        encodeURIComponent('Invite record save ho gaya (Pending). Signup hotay hi active ho jayega.')
      return redirect(redirectTarget)
    } catch (err: any) {
      if (isNextRedirect(err)) throw err
      redirectTarget =
        '/team?error=' + encodeURIComponent(err?.message || 'Unexpected error while saving member.')
      return redirect(redirectTarget)
    }
  }

  const updateMemberInline = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const memberId = String(formData.get('memberId') || '')
    const nextRole = sanitizeRole(formData.get('role'))
    const rawStatus = String(formData.get('status') || 'active')
    const nextStatus = rawStatus === 'suspended' ? 'suspended' : 'active'

    const supabaseClient = await createClient()
    const { data: target } = await supabaseClient
      .from('farm_users')
      .select('id, user_id, invited_email, role, status')
      .eq('id', memberId)
      .eq('farm_id', farm.id)
      .maybeSingle()

    if (!target) {
      return redirect('/team?error=' + encodeURIComponent('Member not found.'))
    }

    if (target.status === 'invited') {
      return redirect(
        '/team?error=' +
          encodeURIComponent(
            'Pending Invite ka role/status yahan se change nahi hoga. Pehle usko signup karne do.'
          )
      )
    }

    if (target.user_id === gate.currentUser.id) {
      return redirect(
        '/team?error=' + encodeURIComponent('Aap khud ka role ya status change nahi kar sakte.')
      )
    }

    if (target.role === 'admin' && (nextRole !== 'admin' || nextStatus === 'suspended')) {
      const { count } = await supabaseClient
        .from('farm_users')
        .select('id', { count: 'exact', head: true })
        .eq('farm_id', farm.id)
        .eq('role', 'admin')
        .eq('status', 'active')

      if ((count || 0) <= 1) {
        return redirect(
          '/team?error=' +
            encodeURIComponent('Aakhri Admin ko demote ya suspend nahi kar sakte.')
        )
      }
    }

    const { error } = await supabaseClient
      .from('farm_users')
      .update({ role: nextRole, status: nextStatus })
      .eq('id', memberId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    await writeAudit(
      supabaseClient,
      gate.currentUser.id,
      'member_inline_update',
      `Admin ${gate.currentUser.email || 'Admin'} ne ${
        target.invited_email || 'member'
      } ka role/status (${nextRole} / ${nextStatus}) update kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Member updated.'))
  }

  const removeMember = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const memberId = String(formData.get('memberId') || '')
    const supabaseClient = await createClient()

    const { data: target } = await supabaseClient
      .from('farm_users')
      .select('id, user_id, invited_email, role, status')
      .eq('id', memberId)
      .eq('farm_id', farm.id)
      .maybeSingle()

    if (!target) {
      return redirect('/team?error=' + encodeURIComponent('Member not found.'))
    }
    if (target.user_id && target.user_id === gate.currentUser.id) {
      return redirect(
        '/team?error=' + encodeURIComponent('Aap khud ko remove nahi kar sakte.')
      )
    }
    if (target.role === 'admin' && target.status === 'active') {
      const { count } = await supabaseClient
        .from('farm_users')
        .select('id', { count: 'exact', head: true })
        .eq('farm_id', farm.id)
        .eq('role', 'admin')
        .eq('status', 'active')

      if ((count || 0) <= 1) {
        return redirect(
          '/team?error=' +
            encodeURIComponent(
              'Aakhri Admin ko remove nahi kar sakte. Pehle kisi aur ko Admin banao.'
            )
        )
      }
    }

    const { error } = await supabaseClient
      .from('farm_users')
      .delete()
      .eq('id', memberId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    await writeAudit(
      supabaseClient,
      gate.currentUser.id,
      'member_remove',
      `Admin ${gate.currentUser.email || 'Admin'} ne ${
        target.invited_email || 'member'
      } ko remove kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Team member removed from farm.'))
  }

  const resendInvite = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const memberId = String(formData.get('memberId') || '')
    const supabaseClient = await createClient()

    const { data: target } = await supabaseClient
      .from('farm_users')
      .select('id, invited_email, role, status')
      .eq('id', memberId)
      .eq('farm_id', farm.id)
      .maybeSingle()

    if (!target?.invited_email || target.status !== 'invited') {
      return redirect('/team?error=' + encodeURIComponent('Pending invite nahi mila.'))
    }

    try {
      if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
        const adminClient = createAdminClient()
        await adminClient.auth.admin.inviteUserByEmail(target.invited_email, {
          data: { invited_farm_id: farm.id, invited_role: target.role },
        })
      }
    } catch {
      // Ignore if admin email delivery is not configured
    }

    await supabaseClient
      .from('farm_users')
      .update({ invited_at: new Date().toISOString() })
      .eq('id', target.id)
      .eq('farm_id', farm.id)

    await writeAudit(
      supabaseClient,
      gate.currentUser.id,
      'member_invite_resend',
      `Admin ${gate.currentUser.email || 'Admin'} ne ${target.invited_email} ko invite resend kiya`
    )
    return redirect(
      '/team?msg=' + encodeURIComponent(`Invite resent to ${target.invited_email}.`)
    )
  }

  const paySalary = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const targetUserId = String(formData.get('user_id') || '')
    const payMonth = String(formData.get('pay_month') || currentMonth)
    const rawPayType = String(formData.get('pay_type') || 'salary')
    const payType = (['salary', 'advance', 'bonus', 'deduction'].includes(rawPayType)
      ? rawPayType
      : 'salary') as 'salary' | 'advance' | 'bonus' | 'deduction'
    const amount = Number(formData.get('amount')) || 0
    const customNotes = String(formData.get('notes') || '').trim()

    if (!targetUserId || amount <= 0) {
      return redirect('/team?error=' + encodeURIComponent('Valid member aur amount daalo.'))
    }

    const supabaseClient = await createClient()

    if (payType === 'salary') {
      const { data: existingSalary } = await supabaseClient
        .from('team_salary_payments')
        .select('id')
        .eq('farm_id', farm.id)
        .eq('user_id', targetUserId)
        .eq('pay_month', payMonth)
        .eq('pay_type', 'salary')
        .maybeSingle()

      if (existingSalary) {
        return redirect(
          '/team?error=' +
            encodeURIComponent(`${payMonth} ki salary is member ko pehle hi pay ho chuki hai.`)
        )
      }
    }

    const memberInfo = members.find((m) => m.user_id === targetUserId)
    const staffLabel = memberInfo?.name || 'Staff'
    const walletNote =
      customNotes ||
      `[SALARY | ${staffLabel}] ${payMonth} ${payType} Rs. ${amount.toLocaleString('en-US')}`
    const referenceKey =
      payType === 'salary'
        ? `SALARY:${targetUserId}:${payMonth}`
        : `SALARY_TXN:${targetUserId}:${payMonth}:${payType}:${Date.now()}`

    const { data: walletTx, error: walletErr } = await supabaseClient
      .from('wallet_transactions')
      .insert([
        {
          farm_id: farm.id,
          wallet_code: 'OPERATING_CASH',
          direction: payType === 'deduction' ? 'IN' : 'OUT',
          category: 'DAILY_EXPENSE',
          amount,
          tx_date: todayStr,
          reference_key: referenceKey,
          notes: walletNote,
          created_by: gate.currentUser.id,
        },
      ])
      .select('id')
      .maybeSingle()

    if (walletErr) {
      return redirect('/team?error=' + encodeURIComponent(walletErr.message))
    }

    const { error: salErr } = await supabaseClient.from('team_salary_payments').insert([
      {
        farm_id: farm.id,
        user_id: targetUserId,
        pay_month: payMonth,
        amount,
        pay_type: payType,
        pay_date: todayStr,
        wallet_transaction_id: walletTx?.id || null,
        notes: walletNote,
      },
    ])

    if (salErr) {
      if (walletTx?.id) {
        await supabaseClient.from('wallet_transactions').delete().eq('id', walletTx.id)
      }
      return redirect('/team?error=' + encodeURIComponent(salErr.message))
    }

    await writeAudit(
      supabaseClient,
      gate.currentUser.id,
      'salary_pay',
      `Admin ${gate.currentUser.email || 'Admin'} ne ${staffLabel} ko ${payMonth} (${payType}) Rs. ${amount.toLocaleString('en-US')} record kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Salary payment recorded & wallet updated.'))
  }

  const markAttendance = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const targetUserId = String(formData.get('user_id') || '')
    const dateVal = String(formData.get('work_date') || todayStr)
    const rawAtt = String(formData.get('status') || 'present')
    const attStatus = (['present', 'absent', 'half_day', 'leave'].includes(rawAtt)
      ? rawAtt
      : 'present') as 'present' | 'absent' | 'half_day' | 'leave'

    if (!targetUserId) {
      return redirect('/team?error=' + encodeURIComponent('Member required.'))
    }

    const supabaseClient = await createClient()
    const { error } = await supabaseClient.from('team_attendance').upsert(
      [
        {
          farm_id: farm.id,
          user_id: targetUserId,
          work_date: dateVal,
          status: attStatus,
        },
      ],
      { onConflict: 'farm_id,user_id,work_date' }
    )

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Attendance saved.'))
  }

  const createTask = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const title = String(formData.get('title') || '').trim()
    const assignedTo = String(formData.get('assigned_to') || '')
    const animalId = String(formData.get('animal_id') || '').trim() || null
    const dueDate = String(formData.get('due_date') || '').trim() || null
    const rawPriority = String(formData.get('priority') || 'normal')
    const priority = (['low', 'normal', 'high'].includes(rawPriority) ? rawPriority : 'normal') as
      | 'low'
      | 'normal'
      | 'high'

    if (!title || !assignedTo) {
      return redirect('/team?error=' + encodeURIComponent('Task title aur staff zaroori hai.'))
    }

    const supabaseClient = await createClient()
    const { error } = await supabaseClient.from('team_tasks').insert([
      {
        farm_id: farm.id,
        assigned_to: assignedTo,
        assigned_by: gate.currentUser.id,
        animal_id: animalId,
        title,
        due_date: dueDate,
        priority,
        status: 'pending',
      },
    ])

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task assigned.'))
  }

  const updateTaskStatus = async (formData: FormData) => {
    'use server'
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const taskId = String(formData.get('taskId') || '')
    const rawSt = String(formData.get('status') || 'pending')
    const nextStatus = (['pending', 'in_progress', 'done', 'cancelled'].includes(rawSt)
      ? rawSt
      : 'pending') as 'pending' | 'in_progress' | 'done' | 'cancelled'

    const supabaseClient = await createClient()
    const { error } = await supabaseClient
      .from('team_tasks')
      .update({
        status: nextStatus,
        completed_at: nextStatus === 'done' ? new Date().toISOString() : null,
      })
      .eq('id', taskId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task status updated.'))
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
            updateTaskStatus,
          }}
        />
      </div>
    </div>
  )
}