'use server'

import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { redirect } from 'next/navigation'
import { getUserFarmAndRole } from '@/utils/rbac'
import { getPakistanDateString } from '@/utils/financesHelpers'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function sanitizeRole(raw: unknown): 'admin' | 'staff' {
  return raw === 'admin' ? 'admin' : 'staff'
}

function isNextRedirect(err: unknown): boolean {
  const digest = (err as { digest?: string } | null)?.digest
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')
}

function getSiteUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'https://livestock-saas.vercel.app'
}

async function verifyAdminAction() {
  const authCtx = await getUserFarmAndRole()
  if (!authCtx.user) {
    return { ok: false as const, redirectTo: '/login' }
  }
  if (authCtx.isSuspended) {
    return {
      ok: false as const,
      redirectTo:
        '/suspended?error=' +
        encodeURIComponent('Aapka account is farm se Suspended hai. Admin se rabta karein.'),
    }
  }
  if (!authCtx.farm) {
    return {
      ok: false as const,
      redirectTo: '/onboarding',
    }
  }
  if (authCtx.role !== 'admin') {
    return {
      ok: false as const,
      redirectTo: '/animals?error=' + encodeURIComponent('Access Denied: Admin only.'),
    }
  }
  return {
    ok: true as const,
    currentUser: authCtx.user,
    farm: authCtx.farm,
  }
}

async function writeAudit(
  dbClient: any,
  farmId: string,
  actorId: string,
  actionType: string,
  summary: string
) {
  try {
    await dbClient.from('farm_activity_logs').insert([
      {
        farm_id: farmId,
        actor_user_id: actorId,
        action_type: actionType,
        summary,
      },
    ])
  } catch {
    // Do not fail main action if audit log table/policy is unavailable
  }
}

export async function saveMember(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
    const email = ((formData.get('email') as string) || '').trim().toLowerCase()
    if (!email || !EMAIL_REGEX.test(email)) {
      return redirect('/team?error=' + encodeURIComponent('Valid email daalo.'))
    }
    if (currentUser.email && email === currentUser.email.toLowerCase()) {
      return redirect('/team?error=' + encodeURIComponent('Aap khud ka email add nahi kar sakte.'))
    }

    const memberRole = sanitizeRole(formData.get('role'))
    const jobTitle = ((formData.get('job_title') as string) || 'Feeder').trim()
    const monthlySalary = Math.max(0, Number(formData.get('monthly_salary')) || 0)
    const dailyWage = Math.max(0, Number(formData.get('daily_wage')) || 0)
    const phone = ((formData.get('phone') as string) || '').trim() || null

    if (monthlySalary <= 0 && dailyWage <= 0) {
      return redirect(
        '/team?error=' +
          encodeURIComponent('Monthly Salary ya Daily Wage me se kam az kam aik daalo.')
      )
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
          if (matchedProfileId === currentUser.id) {
            return redirect(
              '/team?error=' + encodeURIComponent('Aap khud ko staff demote nahi kar sakte.')
            )
          }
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
                  'Aakhri Admin ko demote nahi kar sakte. Pehle kisi aur ko Admin banao.'
                )
            )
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

        if (updErr) return redirect('/team?error=' + encodeURIComponent(updErr.message))
        await writeAudit(
          supabaseClient,
          farm.id,
          currentUser.id,
          'role_update',
          `Admin ${currentUser.email || 'Admin'} ne ${email} ko ${memberRole} update/activate kiya`
        )
        return redirect('/team?msg=' + encodeURIComponent('Team member updated successfully.'))
      }

      const { error: insErr } = await supabaseClient.from('farm_users').insert([
        {
          farm_id: farm.id,
          user_id: matchedProfileId,
          invited_email: email,
          role: memberRole,
          status: 'active',
          joined_at: new Date().toISOString(),
          invited_by: currentUser.id,
          job_title: jobTitle,
          monthly_salary: monthlySalary,
          daily_wage: dailyWage,
          phone,
        },
      ])

      if (insErr) return redirect('/team?error=' + encodeURIComponent(insErr.message))
      await writeAudit(
        supabaseClient,
        farm.id,
        currentUser.id,
        'member_add',
        `Admin ${currentUser.email || 'Admin'} ne ${email} ko ${memberRole} add kiya`
      )
      return redirect('/team?msg=' + encodeURIComponent('Team member added successfully.'))
    }

    let mailSent = false
    let mailErrorText = ''
    const siteUrl = getSiteUrl()

    try {
      if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        mailErrorText = 'SUPABASE_SERVICE_ROLE_KEY missing hai'
      } else {
        const adminClient = createAdminClient()
        const { error: inviteMailErr } = await adminClient.auth.admin.inviteUserByEmail(email, {
          data: { invited_farm_id: farm.id, invited_role: memberRole },
          redirectTo: `${siteUrl}/set-password`,
        })
        if (inviteMailErr) {
          mailErrorText = inviteMailErr.message
        } else {
          mailSent = true
        }
      }
    } catch (e: any) {
      mailErrorText = e?.message || 'Invite mail send nahi ho saki'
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
          invited_by: currentUser.id,
        })
        .eq('id', pendingInviteRow.id)
        .eq('farm_id', farm.id)

      if (updPendingErr) {
        return redirect('/team?error=' + encodeURIComponent(updPendingErr.message))
      }
      await writeAudit(
        supabaseClient,
        farm.id,
        currentUser.id,
        'member_invite_resend',
        `Admin ${currentUser.email || 'Admin'} ne ${email} ka pending invite update/resend kiya`
      )
      return redirect(
        '/team?msg=' +
          encodeURIComponent(
            mailSent
              ? `Invite updated aur ${email} ko email bhej di gayi hai.`
              : `Invite record update ho gaya, lekin email send nahi hui (${mailErrorText}).`
          )
      )
    }

    const { error: inviteErr } = await supabaseClient.from('farm_users').insert([
      {
        farm_id: farm.id,
        user_id: null,
        invited_email: email,
        role: memberRole,
        status: 'invited',
        invited_at: new Date().toISOString(),
        invited_by: currentUser.id,
        job_title: jobTitle,
        monthly_salary: monthlySalary,
        daily_wage: dailyWage,
        phone,
      },
    ])

    if (inviteErr) return redirect('/team?error=' + encodeURIComponent(inviteErr.message))
    await writeAudit(
      supabaseClient,
      farm.id,
      currentUser.id,
      'member_invite',
      `Admin ${currentUser.email || 'Admin'} ne ${email} ko ${memberRole} invite bheja`
    )
    return redirect(
      '/team?msg=' +
        encodeURIComponent(
          mailSent
            ? `Invite save ho gaya aur ${email} ko email bhej di gayi hai.`
            : `Invite record save ho gaya (Pending), lekin email send nahi hui (${mailErrorText}).`
        )
    )
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect(
      '/team?error=' + encodeURIComponent(err?.message || 'Unexpected error while saving member.')
    )
  }
}

export async function updateMemberInline(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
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

    if (target.user_id === currentUser.id) {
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
      farm.id,
      currentUser.id,
      'member_inline_update',
      `Admin ${currentUser.email || 'Admin'} ne ${
        target.invited_email || 'member'
      } ka role/status (${nextRole} / ${nextStatus}) update kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Member updated.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Update failed.'))
  }
}

export async function removeMember(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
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
    if (target.user_id && target.user_id === currentUser.id) {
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
      farm.id,
      currentUser.id,
      'member_remove',
      `Admin ${currentUser.email || 'Admin'} ne ${
        target.invited_email || 'member'
      } ko remove kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Team member removed from farm.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Remove failed.'))
  }
}

export async function resendInvite(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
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

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return redirect(
        '/team?error=' + encodeURIComponent('SUPABASE_SERVICE_ROLE_KEY set nahi hai.')
      )
    }

    const siteUrl = getSiteUrl()
    const adminClient = createAdminClient()
    const { error: resendErr } = await adminClient.auth.admin.inviteUserByEmail(
      target.invited_email,
      {
        data: { invited_farm_id: farm.id, invited_role: target.role },
        redirectTo: `${siteUrl}/set-password`,
      }
    )

    if (resendErr) {
      return redirect('/team?error=' + encodeURIComponent(resendErr.message))
    }

    await supabaseClient
      .from('farm_users')
      .update({ invited_at: new Date().toISOString() })
      .eq('id', target.id)
      .eq('farm_id', farm.id)

    await writeAudit(
      supabaseClient,
      farm.id,
      currentUser.id,
      'member_invite_resend',
      `Admin ${currentUser.email || 'Admin'} ne ${target.invited_email} ko invite resend kiya`
    )
    return redirect(
      '/team?msg=' + encodeURIComponent(`Invite resent to ${target.invited_email}.`)
    )
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Resend failed.'))
  }
}

export async function paySalary(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
    const todayStr = getPakistanDateString()
    const currentMonth = todayStr.slice(0, 7)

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

    const { data: targetMemberRow } = await supabaseClient
      .from('farm_users')
      .select('invited_email')
      .eq('farm_id', farm.id)
      .eq('user_id', targetUserId)
      .maybeSingle()

    const staffLabel = targetMemberRow?.invited_email?.split('@')[0] || 'Staff'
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
          created_by: currentUser.id,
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
      farm.id,
      currentUser.id,
      'salary_pay',
      `Admin ${currentUser.email || 'Admin'} ne ${staffLabel} ko ${payMonth} (${payType}) Rs. ${amount.toLocaleString('en-US')} record kiya`
    )
    return redirect('/team?msg=' + encodeURIComponent('Salary payment recorded & wallet updated.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Salary payment failed.'))
  }
}

export async function markAttendance(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { farm } = gate
    const todayStr = getPakistanDateString()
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
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Attendance failed.'))
  }
}

export async function createTask(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { currentUser, farm } = gate
    const title = String(formData.get('title') || '').trim()
    const category = String(formData.get('category') || 'General').trim() || 'General'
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
        assigned_by: currentUser.id,
        animal_id: animalId,
        title,
        category,
        due_date: dueDate,
        priority,
        status: 'pending',
      },
    ])

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task assigned.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Task creation failed.'))
  }
}

export async function editTask(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { farm } = gate
    const taskId = String(formData.get('taskId') || '')
    const title = String(formData.get('title') || '').trim()
    const category = String(formData.get('category') || 'General').trim() || 'General'
    const assignedTo = String(formData.get('assigned_to') || '')
    const animalId = String(formData.get('animal_id') || '').trim() || null
    const dueDate = String(formData.get('due_date') || '').trim() || null
    const rawPriority = String(formData.get('priority') || 'normal')
    const priority = (['low', 'normal', 'high'].includes(rawPriority) ? rawPriority : 'normal') as
      | 'low'
      | 'normal'
      | 'high'

    if (!taskId || !title || !assignedTo) {
      return redirect('/team?error=' + encodeURIComponent('Task ID, title aur staff zaroori hai.'))
    }

    const supabaseClient = await createClient()
    const { error } = await supabaseClient
      .from('team_tasks')
      .update({
        title,
        category,
        assigned_to: assignedTo,
        animal_id: animalId,
        due_date: dueDate,
        priority,
      })
      .eq('id', taskId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task updated.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Task edit failed.'))
  }
}

export async function deleteTask(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { farm } = gate
    const taskId = String(formData.get('taskId') || '')
    if (!taskId) {
      return redirect('/team?error=' + encodeURIComponent('Task ID required.'))
    }

    const supabaseClient = await createClient()
    const { error } = await supabaseClient
      .from('team_tasks')
      .delete()
      .eq('id', taskId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task deleted.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Task delete failed.'))
  }
}

export async function updateTaskStatus(formData: FormData) {
  try {
    const gate = await verifyAdminAction()
    if (!gate.ok) return redirect(gate.redirectTo)

    const { farm } = gate
    const taskId = String(formData.get('taskId') || '')
    const rawSt = String(formData.get('status') || 'pending')
    const nextStatus = rawSt === 'done' ? 'done' : 'pending'
    const nowIso = nextStatus === 'done' ? new Date().toISOString() : null

    const supabaseClient = await createClient()
    const { error } = await supabaseClient
      .from('team_tasks')
      .update({
        status: nextStatus,
        done_at: nowIso,
        completed_at: nowIso,
        done_note: nextStatus === 'done' ? undefined : null,
      })
      .eq('id', taskId)
      .eq('farm_id', farm.id)

    if (error) return redirect('/team?error=' + encodeURIComponent(error.message))
    return redirect('/team?msg=' + encodeURIComponent('Task status updated.'))
  } catch (err: any) {
    if (isNextRedirect(err)) throw err
    return redirect('/team?error=' + encodeURIComponent(err?.message || 'Task update failed.'))
  }
}