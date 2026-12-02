import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getUserFarmAndRole, isAdminRole, isPartnerRole } from '@/utils/rbac'
import {
  calculateAllocatedCaretakerCost,
  calculateCaretakerPerAnimalPerDay,
  calculateMusharakahAccumulatedCost,
  getDaysInYearMonth,
  MUSHARAKAH_BUDGET_CATEGORIES,
  MusharakahBudgetCategory,
  UNBUDGETED_EXPENSE_THRESHOLD_PKR,
} from '@/utils/musharakah'
import { daysBetweenDateStrings, formatDateDDMMYYYY } from '@/utils/breakeven'

function getNextMonthStartDate(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  if (!year || !month || month < 1 || month > 12) {
    return `${yearMonth}-31`
  }
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`
}

export default async function MusharakahPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; error?: string; month?: string }>
}) {
  const sp = await searchParams
  const { user, farm, role, partnerRecord } = await getUserFarmAndRole()

  if (!user) return redirect('/login')
  if (!farm) return redirect('/onboarding')

  // Staff never sees /musharakah
  if (!isAdminRole(role) && !isPartnerRole(role)) {
    return redirect('/animals')
  }

  const isAdmin = isAdminRole(role)
  const isPartner = isPartnerRole(role)
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const selectedMonth =
    sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : todayStr.slice(0, 7)
  const daysInMonth = getDaysInYearMonth(selectedMonth)
  const nextMonthStart = getNextMonthStartDate(selectedMonth)

  const supabase = await createClient()

  // Fetch pool(s) strictly scoped to farm / partner's assigned pool
  const { data: pools } = await supabase
    .from('musharakah_pools')
    .select('*')
    .eq('farm_id', farm.id)
    .order('created_at', { ascending: true })

  const activePool =
    (isPartner && partnerRecord?.pool_id
      ? (pools || []).find((p: any) => p.id === partnerRecord.pool_id)
      : (pools || []).find((p: any) => String(p.status || '').toLowerCase() === 'active')) ||
    (pools || [])[0] ||
    null

  if (!activePool) {
    return (
      <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
        <div className="max-w-5xl mx-auto bg-white p-6 rounded-2xl border border-slate-200">
          <h1 className="text-xl font-bold text-slate-900">Musharakah Pool Not Configured</h1>
          <p className="text-sm text-slate-500 mt-1">
            No active Musharakah pool found for this farm.
          </p>
        </div>
      </div>
    )
  }

  // Strictly ring-fenced query: musharakah_tag = 'Musharakah'
  const [
    { data: musharakahAnimals },
    { data: musharakahFinancials },
    { data: budgets },
    { data: healthLogs },
    { data: riskEvents },
    { data: approvals },
    { data: partners },
  ] = await Promise.all([
    supabase
      .from('livestock_master')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('created_at', { ascending: false }),
    supabase
      .from('animal_financial_logs')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('transaction_date', { ascending: false }),
    supabase
      .from('musharakah_budgets')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .eq('budget_month', selectedMonth),
    supabase
      .from('musharakah_health_logs')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('log_date', { ascending: false }),
    supabase
      .from('musharakah_risk_events')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('event_date', { ascending: false }),
    supabase
      .from('musharakah_approvals')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('created_at', { ascending: false }),
    supabase
      .from('musharakah_partners')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .order('created_at', { ascending: true }),
  ])

  const animals = musharakahAnimals || []
  const finLogs = musharakahFinancials || []
  const partnerList = partners || []
  const activeAnimals = animals.filter((a: any) => a.status === 'Active')
  const avgMusharakahAnimals = Math.max(
    activeAnimals.length,
    animals.length > 0 ? activeAnimals.length : 1
  )

  const animalById = new Map<string, any>()
  for (const a of animals) {
    animalById.set(a.id, a)
  }

  const monthlyCaretakerWage = Number(activePool.monthly_caretaker_wage || 0)
  const caretakerPerAnimalPerDay = calculateCaretakerPerAnimalPerDay({
    monthlyCaretakerWage,
    daysInMonth,
    averageMusharakahAnimals: avgMusharakahAnimals,
  })

  // Budget & Actuals by Category for selectedMonth
  const budgetMap = new Map<MusharakahBudgetCategory, number>()
  for (const cat of MUSHARAKAH_BUDGET_CATEGORIES) budgetMap.set(cat, 0)
  for (const b of budgets || []) {
    budgetMap.set(b.category as MusharakahBudgetCategory, Number(b.budget_amount || 0))
  }

  const monthLogs = finLogs.filter((f: any) =>
    String(f.transaction_date || '').startsWith(selectedMonth)
  )
  const actualByCategory = new Map<MusharakahBudgetCategory, number>()
  for (const cat of MUSHARAKAH_BUDGET_CATEGORIES) actualByCategory.set(cat, 0)

  for (const log of monthLogs) {
    if (log.entry_type !== 'Expense') continue
    const c = String(log.category || '').toLowerCase()
    const amt = Number(log.amount || 0)
    if (c.includes('feed')) actualByCategory.set('Feed', (actualByCategory.get('Feed') || 0) + amt)
    else if (c.includes('vacc'))
      actualByCategory.set('Vaccine', (actualByCategory.get('Vaccine') || 0) + amt)
    else if (c.includes('caretaker') || c.includes('labour') || c.includes('labor'))
      actualByCategory.set('Caretaker', (actualByCategory.get('Caretaker') || 0) + amt)
    else if (c.includes('transport') || c.includes('mandi'))
      actualByCategory.set('Transport', (actualByCategory.get('Transport') || 0) + amt)
    else actualByCategory.set('Other', (actualByCategory.get('Other') || 0) + amt)
  }

  // Pool-level Revenue, Logged Expenses, and Profit/Loss Share Summary
  let totalRevenue = 0
  let totalLoggedExpenses = 0
  for (const log of finLogs) {
    const amt = Number(log.amount || 0)
    if (log.entry_type === 'Revenue') totalRevenue += amt
    else if (log.entry_type === 'Expense') totalLoggedExpenses += amt
  }

  const totalAnimalCost = animals.reduce(
    (s: number, a: any) =>
      s +
      (Number(a.agreed_valuation || 0) > 0
        ? Number(a.agreed_valuation)
        : Number(a.cost_basis || 0)),
    0
  )

  const totalPoolOutflow = totalAnimalCost + totalLoggedExpenses
  const netPoolPnL = totalRevenue - totalPoolOutflow
  const partnerSharePct = Number(activePool.partner_profit_share_pct ?? 50)
  const founderSharePct = Number(activePool.founder_profit_share_pct ?? 50)
  const partnerProfitShare = netPoolPnL > 0 ? (netPoolPnL * partnerSharePct) / 100 : 0
  const founderProfitShare = netPoolPnL > 0 ? (netPoolPnL * founderSharePct) / 100 : 0

  // Server Action: Admin adds Musharakah Partner
  const addMusharakahPartner = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied.')}`)
    }
    const partnerName = ((formData.get('partner_name') as string) || '').trim()
    const email = ((formData.get('email') as string) || '').trim().toLowerCase()
    const cash = Math.max(0, Number((formData.get('cash_contributed') as string) || '0') || 0)

    if (!partnerName || !email) {
      return redirect(`/musharakah?error=${encodeURIComponent('Partner name and email are required.')}`)
    }

    const sb = await createClient()
    const { error } = await sb.from('musharakah_partners').insert([
      {
        farm_id: auth.farm.id,
        pool_id: activePool.id,
        user_id: null,
        email,
        partner_name: partnerName,
        cash_contributed: cash,
        status: 'invited',
      },
    ])
    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)

    // Partner ko Email pe Invite Link bhejo - Password Set karne ke liye
    const { createAdminClient } = await import('@/utils/supabase/admin')
    const admin = createAdminClient()
    const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/set-password`,
    })
    if (inviteError) {
      return redirect(
        `/musharakah?error=${encodeURIComponent(
          'Partner Added, lekin Invite Email nahi gaya: ' + inviteError.message
        )}`
      )
    }

    return redirect(
      `/musharakah?msg=${encodeURIComponent(
        'Partner Added + Invite Email bhej diya. Partner Email se Password set karke Login karega.'
      )}`
    )
  }

  // Server Action: Admin activates or updates partner status/cash
  const updatePartnerStatus = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const partnerId = ((formData.get('partner_id') as string) || '').trim()
    const nextStatus = ((formData.get('status') as string) || 'active').trim().toLowerCase()

    if (!partnerId || !['active', 'invited', 'inactive'].includes(nextStatus)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Invalid partner status update.')}`)
    }

    const sb = await createClient()
    const { error } = await sb
      .from('musharakah_partners')
      .update({ status: nextStatus })
      .eq('id', partnerId)
      .eq('farm_id', auth.farm.id)
      .eq('pool_id', activePool.id)

    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)
    return redirect(`/musharakah?msg=${encodeURIComponent(`Partner status updated to ${nextStatus}.`)}`)
  }

  // Server Action: Admin sets Musharakah Monthly Budget
  const saveMonthlyBudget = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const targetMonth = ((formData.get('budget_month') as string) || selectedMonth).trim()
    const rows = MUSHARAKAH_BUDGET_CATEGORIES.map(cat => ({
      farm_id: auth.farm!.id,
      pool_id: activePool.id,
      budget_month: targetMonth,
      category: cat,
      budget_amount: Math.max(0, parseFloat((formData.get(`budget_${cat}`) as string) || '0') || 0),
      created_by: auth.user!.id,
      updated_at: new Date().toISOString(),
    }))

    const sb = await createClient()
    const { error } = await sb
      .from('musharakah_budgets')
      .upsert(rows, { onConflict: 'pool_id,budget_month,category' })

    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)
    return redirect(
      `/musharakah?month=${targetMonth}&msg=${encodeURIComponent('Musharakah Monthly Budget saved.')}`
    )
  }

  // Server Action: Admin logs Musharakah Expense (flags >3,000 PKR unbudgeted/excess for Partner approval)
  const addMusharakahExpense = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }

    const animalId = ((formData.get('animal_id') as string) || '').trim()
    const category = ((formData.get('category') as string) || 'Feed').trim()
    const amount = Math.max(0, parseFloat((formData.get('amount') as string) || '0') || 0)
    const txnDate = ((formData.get('transaction_date') as string) || todayStr).trim()
    const notes = ((formData.get('notes') as string) || '').trim()

    if (!animalId || amount <= 0) {
      return redirect(`/musharakah?error=${encodeURIComponent('Select an animal and valid amount.')}`)
    }

    const sb = await createClient()
    const { error } = await sb.from('animal_financial_logs').insert([
      {
        animal_id: animalId,
        farm_id: auth.farm.id,
        entry_type: 'Expense',
        category,
        amount,
        transaction_date: txnDate,
        notes: notes || null,
        musharakah_tag: 'Musharakah',
      },
    ])

    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)

    const txnMonth = txnDate.slice(0, 7)
    const txnNextMonthStart = getNextMonthStartDate(txnMonth)
    const mappedCat: MusharakahBudgetCategory =
      category === 'Vaccine' ||
      category === 'Caretaker' ||
      category === 'Transport' ||
      category === 'Feed'
        ? category
        : 'Other'

    const { data: monthBudgets } = await sb
      .from('musharakah_budgets')
      .select('category, budget_amount')
      .eq('pool_id', activePool.id)
      .eq('budget_month', txnMonth)

    const budgetAmt = Number(
      (monthBudgets || []).find((b: any) => b.category === mappedCat)?.budget_amount || 0
    )

    const { data: monthExpenses } = await sb
      .from('animal_financial_logs')
      .select('amount, category')
      .eq('farm_id', auth.farm.id)
      .eq('musharakah_tag', 'Musharakah')
      .eq('entry_type', 'Expense')
      .gte('transaction_date', `${txnMonth}-01`)
      .lt('transaction_date', txnNextMonthStart)

    const spentInCat = (monthExpenses || [])
      .filter((r: any) => {
        const c = String(r.category || '').toLowerCase()
        if (mappedCat === 'Feed') return c.includes('feed')
        if (mappedCat === 'Vaccine') return c.includes('vacc')
        if (mappedCat === 'Caretaker')
          return c.includes('caretaker') || c.includes('labour') || c.includes('labor')
        if (mappedCat === 'Transport') return c.includes('transport') || c.includes('mandi')
        return (
          !c.includes('feed') &&
          !c.includes('vacc') &&
          !c.includes('caretaker') &&
          !c.includes('labour') &&
          !c.includes('labor') &&
          !c.includes('transport') &&
          !c.includes('mandi')
        )
      })
      .reduce((s: number, r: any) => s + Number(r.amount || 0), 0)

    const unbudgetedExcess = budgetAmt <= 0 ? amount : Math.max(0, spentInCat - budgetAmt)
    if (unbudgetedExcess > UNBUDGETED_EXPENSE_THRESHOLD_PKR) {
      await sb.from('musharakah_approvals').insert([
        {
          farm_id: auth.farm.id,
          pool_id: activePool.id,
          musharakah_tag: 'Musharakah',
          approval_type: 'unbudgeted_expense_over_threshold',
          amount: unbudgetedExcess,
          reason: `Unbudgeted/excess ${mappedCat} expense (PKR ${unbudgetedExcess.toLocaleString()} over budget) on ${txnDate}`,
          status: 'pending',
          related_animal_id: animalId,
          payload: {
            category: mappedCat,
            total_expense: amount,
            budget: budgetAmt,
            spent: spentInCat,
          },
          requested_by: auth.user.id,
        },
      ])
    }

    return redirect(
      `/musharakah?month=${txnMonth}&msg=${encodeURIComponent('Musharakah expense recorded.')}`
    )
  }

  // Server Action: Admin records Musharakah Sale (flags sale in loss against Total Accumulated Cost)
  const recordMusharakahSale = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }

    const animalId = ((formData.get('animal_id') as string) || '').trim()
    const salePrice = Math.max(0, parseFloat((formData.get('sale_price') as string) || '0') || 0)
    const saleDate = ((formData.get('sale_date') as string) || todayStr).trim()
    const notes = ((formData.get('notes') as string) || '').trim()

    const sb = await createClient()
    const { data: targetAnimal } = await sb
      .from('livestock_master')
      .select('*')
      .eq('id', animalId)
      .eq('farm_id', auth.farm.id)
      .eq('musharakah_tag', 'Musharakah')
      .single()

    if (!targetAnimal || salePrice <= 0) {
      return redirect(`/musharakah?error=${encodeURIComponent('Invalid animal or sale price.')}`)
    }

    const { data: animalLogs } = await sb
      .from('animal_financial_logs')
      .select('entry_type, category, amount')
      .eq('animal_id', animalId)
      .eq('musharakah_tag', 'Musharakah')

    let feedCost = 0
    let vaccineCost = 0
    let treatmentCost = 0
    for (const l of animalLogs || []) {
      if (l.entry_type !== 'Expense') continue
      const c = String(l.category || '').toLowerCase()
      const amt = Number(l.amount || 0)
      if (c.includes('feed')) feedCost += amt
      else if (c.includes('vacc')) vaccineCost += amt
      else treatmentCost += amt
    }

    const daysHeld = daysBetweenDateStrings(targetAnimal.acquisition_date, saleDate, 1)
    const caretakerCost = calculateAllocatedCaretakerCost({
      monthlyCaretakerWage,
      daysInMonth: getDaysInYearMonth(saleDate.slice(0, 7)),
      averageMusharakahAnimals: avgMusharakahAnimals,
      daysHeld,
    })

    const baseValuation =
      Number(targetAnimal.agreed_valuation || 0) > 0
        ? Number(targetAnimal.agreed_valuation)
        : Number(targetAnimal.cost_basis || 0)

    const totalAccumulatedCost = calculateMusharakahAccumulatedCost({
      purchaseOrAgreedCost: baseValuation,
      feedCost,
      vaccineCost,
      treatmentCost,
      caretakerCost,
    })

    await sb.from('animal_financial_logs').insert([
      {
        animal_id: animalId,
        farm_id: auth.farm.id,
        entry_type: 'Revenue',
        category: 'Sale / Qurbani',
        amount: salePrice,
        transaction_date: saleDate,
        notes: notes || `Musharakah Sale (${targetAnimal.tag_id})`,
        musharakah_tag: 'Musharakah',
      },
    ])

    await sb
      .from('livestock_master')
      .update({ status: 'Sold', exit_date: saleDate })
      .eq('id', animalId)
      .eq('farm_id', auth.farm.id)

    if (salePrice < totalAccumulatedCost) {
      const lossAmount = totalAccumulatedCost - salePrice
      await sb.from('musharakah_approvals').insert([
        {
          farm_id: auth.farm.id,
          pool_id: activePool.id,
          musharakah_tag: 'Musharakah',
          approval_type: 'sale_in_loss',
          amount: lossAmount,
          reason: `Loss sale for ${targetAnimal.tag_id}: Sale PKR ${salePrice.toLocaleString()} vs Total Accumulated Cost PKR ${totalAccumulatedCost.toLocaleString()}`,
          status: 'pending',
          related_animal_id: animalId,
          payload: {
            tag_id: targetAnimal.tag_id,
            sale_price: salePrice,
            total_accumulated_cost: totalAccumulatedCost,
            purchase_or_agreed: baseValuation,
            feed: feedCost,
            vaccine: vaccineCost,
            treatment: treatmentCost,
            caretaker: caretakerCost,
            days_held: daysHeld,
          },
          requested_by: auth.user.id,
        },
      ])
    }

    return redirect(
      `/musharakah?msg=${encodeURIComponent(`Recorded sale for ${targetAnimal.tag_id}.`)}`
    )
  }

  // Server Action: Admin adds manual Health Log or Risk Event
  const addHealthLog = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const animalId = ((formData.get('animal_id') as string) || '').trim()
    const status = ((formData.get('status') as string) || 'Vaccinated').trim()
    const note = ((formData.get('note') as string) || '').trim()
    const sb = await createClient()
    await sb.from('musharakah_health_logs').insert([
      {
        farm_id: auth.farm.id,
        pool_id: activePool.id,
        animal_id: animalId,
        musharakah_tag: 'Musharakah',
        log_date: todayStr,
        status,
        note: note || null,
        created_by: auth.user.id,
      },
    ])
    return redirect(`/musharakah?msg=${encodeURIComponent('Health log added.')}`)
  }

  const addRiskEvent = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const eventType = ((formData.get('event_type') as string) || 'Bemaari').trim()
    const description = ((formData.get('description') as string) || '').trim()
    const impact = ((formData.get('impact') as string) || '').trim()
    if (!description) {
      return redirect(`/musharakah?error=${encodeURIComponent('Risk description required.')}`)
    }
    const sb = await createClient()
    await sb.from('musharakah_risk_events').insert([
      {
        farm_id: auth.farm.id,
        pool_id: activePool.id,
        musharakah_tag: 'Musharakah',
        event_date: todayStr,
        event_type: eventType,
        description,
        impact: impact || null,
        created_by: auth.user.id,
      },
    ])
    return redirect(`/musharakah?msg=${encodeURIComponent('Risk event logged.')}`)
  }

  // Server Action: Partner ONLY approves or rejects pending Musharakah approvals
  const decideApproval = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isPartnerRole(auth.role)) {
      return redirect(
        `/musharakah?error=${encodeURIComponent(
          'Only an active Capital Partner can approve or reject requests.'
        )}`
      )
    }
    const approvalId = ((formData.get('approval_id') as string) || '').trim()
    const decision = ((formData.get('decision') as string) || '').trim()
    const decisionNote = ((formData.get('decision_note') as string) || '').trim()

    if (!approvalId || (decision !== 'approved' && decision !== 'rejected')) {
      return redirect(`/musharakah?error=${encodeURIComponent('Invalid approval decision.')}`)
    }

    const sb = await createClient()
    const { error } = await sb
      .from('musharakah_approvals')
      .update({
        status: decision,
        decided_by: auth.user.id,
        decided_at: new Date().toISOString(),
        decision_note: decisionNote || null,
      })
      .eq('id', approvalId)
      .eq('farm_id', auth.farm.id)
      .eq('musharakah_tag', 'Musharakah')

    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)
    return redirect(`/musharakah?msg=${encodeURIComponent(`Approval ${decision}.`)}`)
  }

  const totalPartnerCash = partnerList
    .filter((p: any) => String(p.status || '').toLowerCase() === 'active')
    .reduce((s: number, p: any) => s + Number(p.cash_contributed || 0), 0)

  const invitedPartnerCash = partnerList
    .filter((p: any) => String(p.status || '').toLowerCase() === 'invited')
    .reduce((s: number, p: any) => s + Number(p.cash_contributed || 0), 0)

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                {isPartner ? 'CAPITAL PARTNER (VIEW + APPROVALS)' : 'ADMIN MUSHARAKAH'}
              </span>
              <h1 className="text-2xl font-bold text-slate-900">{activePool.pool_name}</h1>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Ring-fenced Musharakah pool ({partnerSharePct}% Partner / {founderSharePct}% Founder) • Month: {selectedMonth} ({daysInMonth} days)
            </p>
          </div>

          <form method="GET" action="/musharakah" className="flex items-center gap-2">
            <input
              type="month"
              name="month"
              defaultValue={selectedMonth}
              className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
            />
            <button
              type="submit"
              className="px-3.5 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold"
            >
              Load Month
            </button>
          </form>
        </div>

        {sp.msg && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-medium">
            {decodeURIComponent(sp.msg)}
          </div>
        )}
        {sp.error && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-medium">
            {decodeURIComponent(sp.error)}
          </div>
        )}

        {/* Add Musharakah Partner - Admin Only */}
        {isAdmin && (
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900">Add Musharakah Partner</h2>
            <form action={addMusharakahPartner} className="grid grid-cols-1 sm:grid-cols-4 gap-2 mt-3">
              <input
                name="partner_name"
                required
                placeholder="Partner Name"
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
              <input
                name="email"
                type="email"
                required
                placeholder="Partner Email"
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
              <input
                name="cash_contributed"
                type="number"
                min="0"
                placeholder="Cash (Rs.)"
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
              />
              <button
                type="submit"
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold"
              >
                + Add Partner
              </button>
            </form>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">Musharakah Animals</p>
            <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
              {animals.length}{' '}
              <span className="text-xs font-normal text-slate-500">
                ({activeAnimals.length} Active)
              </span>
            </p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">Active Partner Cash</p>
            <p className="text-2xl font-bold font-mono text-emerald-700 mt-1">
              PKR {totalPartnerCash.toLocaleString()}
            </p>
            {invitedPartnerCash > 0 && (
              <p className="text-[11px] text-amber-600 mt-0.5">
                + PKR {invitedPartnerCash.toLocaleString()} in invited partners
              </p>
            )}
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">Musharakah Valuation Pool</p>
            <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
              PKR {totalAnimalCost.toLocaleString()}
            </p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">Caretaker / Animal / Day</p>
            <p className="text-2xl font-bold font-mono text-amber-700 mt-1">
              PKR {Math.round(caretakerPerAnimalPerDay).toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-400">
              Wage {monthlyCaretakerWage.toLocaleString()} ÷ ({daysInMonth}d × {avgMusharakahAnimals} head)
            </p>
          </div>
        </div>

        {/* Pool Profit / Loss & Share Breakdown */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Pool Profit / Loss &amp; Share Breakdown</h2>
              <p className="text-[11px] text-slate-500">
                Revenue vs Animal Valuation + Logged Expenses • Profit Ratio: {partnerSharePct}% Partner / {founderSharePct}% Founder
              </p>
            </div>
            <span
              className={`text-xs font-mono font-bold px-2.5 py-1 rounded-full ${
                netPoolPnL >= 0
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              Net P&amp;L: {netPoolPnL >= 0 ? '+' : '-'}PKR {Math.abs(netPoolPnL).toLocaleString()}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Total Revenue</p>
              <p className="text-base font-bold font-mono text-emerald-700 mt-1">
                PKR {totalRevenue.toLocaleString()}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Valuation + Logged Expenses</p>
              <p className="text-base font-bold font-mono text-slate-900 mt-1">
                PKR {totalPoolOutflow.toLocaleString()}
              </p>
              <p className="text-[10px] text-slate-400">
                Val: {totalAnimalCost.toLocaleString()} • Exp: {totalLoggedExpenses.toLocaleString()}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
              <p className="text-[11px] text-amber-900">Partner Profit Share ({partnerSharePct}%)</p>
              <p className="text-base font-bold font-mono text-amber-950 mt-1">
                PKR {Math.round(partnerProfitShare).toLocaleString()}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-600">Founder Profit Share ({founderSharePct}%)</p>
              <p className="text-base font-bold font-mono text-slate-900 mt-1">
                PKR {Math.round(founderProfitShare).toLocaleString()}
              </p>
            </div>
          </div>
        </div>

        {/* Partners Roster */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Musharakah Partners</h2>
            <span className="text-xs text-slate-500">{partnerList.length} partner(s)</span>
          </div>
          {partnerList.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {partnerList.map((p: any) => {
                const st = String(p.status || 'invited').toLowerCase()
                return (
                  <div
                    key={p.id}
                    className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{p.partner_name}</span>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            st === 'active'
                              ? 'bg-emerald-100 text-emerald-800'
                              : st === 'invited'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {p.email} • Cash Contributed:{' '}
                        <strong className="font-mono text-slate-800">
                          PKR {Number(p.cash_contributed || 0).toLocaleString()}
                        </strong>
                      </p>
                    </div>

                    {isAdmin && (
                      <form action={updatePartnerStatus} className="flex items-center gap-2">
                        <input type="hidden" name="partner_id" value={p.id} />
                        <select
                          name="status"
                          defaultValue={st}
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                        >
                          <option value="invited">invited</option>
                          <option value="active">active</option>
                          <option value="inactive">inactive</option>
                        </select>
                        <button
                          type="submit"
                          className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold"
                        >
                          Update
                        </button>
                      </form>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-400">
              No Musharakah partners added to this pool yet.
            </div>
          )}
        </div>

        {/* Musharakah Monthly Budget (Set by Admin, View-only for Partner) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold">Musharakah Monthly Budget ({selectedMonth})</h2>
              <p className="text-[11px] text-slate-400">
                Separate from /finances • Categories: Feed, Vaccine, Caretaker, Transport, Other
              </p>
            </div>
            <span className="text-[11px] font-mono text-amber-300">
              Unbudgeted Alert &gt; PKR {UNBUDGETED_EXPENSE_THRESHOLD_PKR.toLocaleString()}
            </span>
          </div>

          <div className="p-6">
            {isAdmin ? (
              <form action={saveMonthlyBudget} className="space-y-4">
                <input type="hidden" name="budget_month" value={selectedMonth} />
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                  {MUSHARAKAH_BUDGET_CATEGORIES.map(cat => {
                    const bVal = budgetMap.get(cat) || 0
                    const aVal = actualByCategory.get(cat) || 0
                    return (
                      <div
                        key={cat}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800">{cat}</span>
                          <span className="text-[11px] font-mono text-slate-500">
                            Spent: {aVal.toLocaleString()}
                          </span>
                        </div>
                        <input
                          type="number"
                          name={`budget_${cat}`}
                          min="0"
                          step="1"
                          defaultValue={bVal}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900"
                        />
                      </div>
                    )
                  })}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold"
                  >
                    Save Monthly Budget
                  </button>
                </div>
              </form>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                {MUSHARAKAH_BUDGET_CATEGORIES.map(cat => {
                  const bVal = budgetMap.get(cat) || 0
                  const aVal = actualByCategory.get(cat) || 0
                  return (
                    <div
                      key={cat}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">{cat}</span>
                        <span className="text-[11px] font-mono text-slate-500">
                          Spent: {aVal.toLocaleString()}
                        </span>
                      </div>
                      <p className="text-sm font-bold font-mono text-slate-900">
                        PKR {bVal.toLocaleString()}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Admin-only Musharakah Expense & Sale Actions */}
        {isAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              action={addMusharakahExpense}
              className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">Log Musharakah Expense</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  name="animal_id"
                  required
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                >
                  <option value="">Select Musharakah Animal...</option>
                  {animals.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.tag_id} ({a.species})
                    </option>
                  ))}
                </select>
                <select
                  name="category"
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                >
                  {MUSHARAKAH_BUDGET_CATEGORIES.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  name="amount"
                  type="number"
                  min="1"
                  required
                  placeholder="Amount (PKR)"
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono"
                />
                <input
                  name="transaction_date"
                  type="date"
                  defaultValue={todayStr}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <input
                name="notes"
                type="text"
                placeholder="Notes..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold"
              >
                Save Musharakah Expense
              </button>
            </form>

            <form
              action={recordMusharakahSale}
              className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Record Musharakah Sale (Loss Check)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  name="animal_id"
                  required
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                >
                  <option value="">Select Animal...</option>
                  {activeAnimals.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.tag_id} ({a.species})
                    </option>
                  ))}
                </select>
                <input
                  name="sale_price"
                  type="number"
                  min="1"
                  required
                  placeholder="Sale Price (PKR)"
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono"
                />
                <input
                  name="sale_date"
                  type="date"
                  defaultValue={todayStr}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <input
                name="notes"
                type="text"
                placeholder="Buyer / sale notes..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold"
              >
                Record Sale &amp; Check Loss
              </button>
            </form>
          </div>
        )}

        {/* Musharakah Approvals Queue (Partner decides; Admin views status) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Musharakah Approvals</h3>
            <span className="text-xs text-slate-500">{(approvals || []).length} records</span>
          </div>
          <div className="divide-y divide-slate-100">
            {(approvals || []).length > 0 ? (
              (approvals || []).map((app: any) => (
                <div
                  key={app.id}
                  className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                        {app.approval_type}
                      </span>
                      <span className="text-xs font-bold font-mono text-slate-900">
                        PKR {Number(app.amount || 0).toLocaleString()}
                      </span>
                      <span
                        className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          app.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : app.status === 'rejected'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {app.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{app.reason}</p>
                    {app.decision_note && (
                      <p className="text-[11px] text-slate-400 mt-0.5">Note: {app.decision_note}</p>
                    )}
                  </div>

                  {isPartner && app.status === 'pending' && (
                    <form action={decideApproval} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="approval_id" value={app.id} />
                      <input
                        type="text"
                        name="decision_note"
                        placeholder="Decision note..."
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                      />
                      <button
                        type="submit"
                        name="decision"
                        value="approved"
                        className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold"
                      >
                        Approve
                      </button>
                      <button
                        type="submit"
                        name="decision"
                        value="rejected"
                        className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-semibold"
                      >
                        Reject
                      </button>
                    </form>
                  )}
                </div>
              ))
            ) : (
              <div className="p-6 text-center text-xs text-slate-400">
                No Musharakah approval requests yet.
              </div>
            )}
          </div>
        </div>

        {/* Health Logs & Risk Events (Manual Founder entry, Partner view-only) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Musharakah Health Logs</h3>
            {isAdmin && (
              <form action={addHealthLog} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  name="animal_id"
                  required
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                >
                  <option value="">Animal...</option>
                  {animals.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.tag_id}
                    </option>
                  ))}
                </select>
                <select
                  name="status"
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                >
                  <option value="Pregnant">Pregnant</option>
                  <option value="Vaccinated">Vaccinated</option>
                  <option value="Sick">Sick</option>
                  <option value="Recovered">Recovered</option>
                </select>
                <div className="flex gap-1.5">
                  <input
                    name="note"
                    type="text"
                    placeholder="Note..."
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold shrink-0"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {(healthLogs || []).map((h: any) => {
                const tag = animalById.get(h.animal_id)?.tag_id
                return (
                  <div key={h.id} className="py-2 text-xs flex items-center justify-between">
                    <div>
                      {tag && (
                        <span className="font-mono font-bold text-slate-900 mr-1.5">
                          [{tag}]
                        </span>
                      )}
                      <span className="font-bold text-slate-800">{h.status}</span>
                      {h.note && <span className="text-slate-500 ml-2">— {h.note}</span>}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatDateDDMMYYYY(h.log_date)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Musharakah Risk Events</h3>
            {isAdmin && (
              <form action={addRiskEvent} className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    name="event_type"
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                  >
                    <option value="Bemaari">Bemaari</option>
                    <option value="Maut">Maut</option>
                    <option value="Market Risk">Market Risk</option>
                    <option value="Related-Party Transaction">Related-Party Transaction</option>
                  </select>
                  <input
                    name="impact"
                    type="text"
                    placeholder="Impact (optional)..."
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    name="description"
                    type="text"
                    required
                    placeholder="Risk event description..."
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold shrink-0"
                  >
                    Log
                  </button>
                </div>
              </form>
            )}
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {(riskEvents || []).map((r: any) => (
                <div key={r.id} className="py-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-rose-800">{r.event_type}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatDateDDMMYYYY(r.event_date)}
                    </span>
                  </div>
                  <p className="text-slate-700 mt-0.5">{r.description}</p>
                  {r.impact && <p className="text-[11px] text-slate-500">Impact: {r.impact}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}