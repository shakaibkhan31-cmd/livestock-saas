import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getUserFarmAndRole, isAdminRole, isPartnerRole } from '@/utils/rbac'
import {
  calculateAllocatedCaretakerCost,
  calculateCaretakerPerAnimalPerDay,
  calculateMusharakahAccumulatedCost,
  calculateMusharakahPoolMetrics,
  createMusharakahApprovalIfNeeded,
  getDaysInYearMonth,
  isVoidText,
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
    withdrawalsRes,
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
    supabase
      .from('musharakah_withdrawals')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .order('withdrawal_date', { ascending: false }),
  ])

  const animals = musharakahAnimals || []
  const finLogs = (musharakahFinancials || []).filter((f: any) => !isVoidText(f.notes))
  const partnerList = partners || []
  const withdrawalList = withdrawalsRes?.error ? [] : withdrawalsRes?.data || []
  const totalWithdrawals = withdrawalList.reduce(
    (sum: number, w: any) => sum + Math.max(0, Number(w.amount || 0)),
    0
  )

  const activeAnimals = animals.filter((a: any) => {
    const st = String(a.status || '').trim()
    return st === 'Active' || st === 'Alive'
  })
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

  const partnerSharePct = Number(activePool.partner_profit_share_pct ?? 70)
  const founderSharePct = Number(activePool.founder_profit_share_pct ?? 30)

  // Realized Cash Profit from Sold Musharakah Animals (Clause 14)
  const soldAnimals = animals.filter(
    (a: any) => String(a.status || '').trim().toLowerCase() === 'sold'
  )
  let realizedRevenueTotal = 0
  let realizedAccumulatedCostTotal = 0
  for (const sa of soldAnimals) {
    const animalFin = finLogs.filter((f: any) => f.animal_id === sa.id)
    const saleRev = animalFin
      .filter((f: any) => f.entry_type === 'Revenue')
      .reduce((s: number, f: any) => s + Number(f.amount || 0), 0)

    let feedCost = 0
    let vaccineCost = 0
    let treatmentCost = 0
    for (const l of animalFin) {
      if (l.entry_type !== 'Expense') continue
      const c = String(l.category || '').toLowerCase()
      const amt = Number(l.amount || 0)
      if (c.includes('feed')) feedCost += amt
      else if (c.includes('vacc')) vaccineCost += amt
      else treatmentCost += amt
    }

    const exitDateStr = sa.exit_date ? String(sa.exit_date).split('T')[0] : todayStr
    const daysHeld = daysBetweenDateStrings(sa.acquisition_date, exitDateStr, 1)
    const caretakerCost = calculateAllocatedCaretakerCost({
      monthlyCaretakerWage,
      daysInMonth: getDaysInYearMonth(exitDateStr.slice(0, 7)),
      averageMusharakahAnimals: avgMusharakahAnimals,
      daysHeld,
    })

    const baseValuation =
      Number(sa.agreed_valuation || 0) > 0
        ? Number(sa.agreed_valuation)
        : Number(sa.cost_basis || 0)

    const accCost = calculateMusharakahAccumulatedCost({
      purchaseOrAgreedCost: baseValuation,
      feedCost,
      vaccineCost,
      treatmentCost,
      caretakerCost,
    })

    realizedRevenueTotal += saleRev
    realizedAccumulatedCostTotal += accCost
  }
  const realizedDistributablePnL = realizedRevenueTotal - realizedAccumulatedCostTotal

  const metrics = calculateMusharakahPoolMetrics({
    partners: partnerList,
    animals,
    financialLogs: finLogs,
    otherAssetsValue: Number(activePool.other_assets_value || 0),
    liabilitiesAmount: Number(activePool.liabilities_amount || 0),
    withdrawalsAmount: totalWithdrawals,
    partnerProfitSharePct: partnerSharePct,
    founderProfitSharePct: founderSharePct,
  })

  // Logged-in partner's own active share ("Mera Hissa")
  const partnerEmail = String((partnerRecord as any)?.email || user.email || '').toLowerCase()
  const currentPartnerRow = isPartner
    ? metrics.partnerBreakdowns.find(
        (p: any) =>
          (partnerRecord?.id && p.id === partnerRecord.id) ||
          (partnerEmail && String(p.email || '').toLowerCase() === partnerEmail)
      ) || null
    : null

  const meraHissaProfitPct =
    currentPartnerRow && metrics.poolCapital > 0
      ? (currentPartnerRow.cash / metrics.poolCapital) * 100
      : 0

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

  // Server Action: Admin updates Pool Settings (caretaker wage, other assets, liabilities, shares)
  const updatePoolSettings = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }

    const poolName = ((formData.get('pool_name') as string) || '').trim() || activePool.pool_name
    const nextPartnerPct = Math.max(
      0,
      Math.min(100, Number((formData.get('partner_profit_share_pct') as string) || '70') || 0)
    )
    const nextFounderPct = Math.max(
      0,
      Math.min(100, Number((formData.get('founder_profit_share_pct') as string) || '30') || 0)
    )
    const nextCaretakerWage = Math.max(
      0,
      Number((formData.get('monthly_caretaker_wage') as string) || '0') || 0
    )
    const nextOtherAssets = Math.max(
      0,
      Number((formData.get('other_assets_value') as string) || '0') || 0
    )
    const nextLiabilities = Math.max(
      0,
      Number((formData.get('liabilities_amount') as string) || '0') || 0
    )

    if (Math.round((nextPartnerPct + nextFounderPct) * 100) !== 10000) {
      return redirect(
        `/musharakah?month=${selectedMonth}&error=${encodeURIComponent(
          'Partner Profit Share % + Founder Profit Share % ka sum 100% hona chahiye.'
        )}`
      )
    }

    const sb = await createClient()
    const { error } = await sb
      .from('musharakah_pools')
      .update({
        pool_name: poolName,
        partner_profit_share_pct: nextPartnerPct,
        founder_profit_share_pct: nextFounderPct,
        monthly_caretaker_wage: nextCaretakerWage,
        other_assets_value: nextOtherAssets,
        liabilities_amount: nextLiabilities,
      })
      .eq('id', activePool.id)
      .eq('farm_id', auth.farm.id)

    if (error) {
      return redirect(
        `/musharakah?month=${selectedMonth}&error=${encodeURIComponent(error.message)}`
      )
    }

    return redirect(
      `/musharakah?month=${selectedMonth}&msg=${encodeURIComponent(
        'Musharakah Pool settings updated.'
      )}`
    )
  }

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
    const rawRole = ((formData.get('partner_role') as string) || 'capital_partner').trim()
    const partnerRole = rawRole === 'founder_as_partner' ? 'founder_as_partner' : 'capital_partner'

    if (!partnerName || !email) {
      return redirect(
        `/musharakah?error=${encodeURIComponent('Partner name and email are required.')}`
      )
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
        role: partnerRole,
        status: 'invited',
      },
    ])
    if (error) return redirect(`/musharakah?error=${encodeURIComponent(error.message)}`)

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

  // Server Action: Admin updates partner status
  const updatePartnerStatus = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const partnerId = ((formData.get('partner_id') as string) || '').trim()
    const nextStatus = ((formData.get('status') as string) || 'active').trim().toLowerCase()

    if (!partnerId || !['active', 'invited', 'suspended', 'exited'].includes(nextStatus)) {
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

  // Server Action: Admin records Profit Payout / Withdrawal
  const recordWithdrawal = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user || !auth.farm || !isAdminRole(auth.role)) {
      return redirect(`/musharakah?error=${encodeURIComponent('Access denied: Admin only.')}`)
    }
    const partnerId = ((formData.get('partner_id') as string) || '').trim() || null
    const amount = Math.max(0, parseFloat((formData.get('amount') as string) || '0') || 0)
    const withdrawalDate = ((formData.get('withdrawal_date') as string) || todayStr).trim()
    const notes = ((formData.get('notes') as string) || '').trim()

    if (amount <= 0) {
      return redirect(`/musharakah?error=${encodeURIComponent('Enter a valid payout amount.')}`)
    }

    const sb = await createClient()
    const { error } = await sb.from('musharakah_withdrawals').insert([
      {
        farm_id: auth.farm.id,
        pool_id: activePool.id,
        partner_id: partnerId,
        amount,
        withdrawal_date: withdrawalDate,
        notes: notes || 'Profit Payout / Withdrawal',
        created_by: auth.user.id,
      },
    ])

    if (error) {
      return redirect(
        `/musharakah?error=${encodeURIComponent('Withdrawal log failed: ' + error.message)}`
      )
    }

    return redirect(
      `/musharakah?msg=${encodeURIComponent(
        `Recorded payout/withdrawal of PKR ${amount.toLocaleString()}.`
      )}`
    )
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

  // Server Action: Admin logs Musharakah Expense (prevents duplicate pending approvals)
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
      .select('amount, category, notes')
      .eq('farm_id', auth.farm.id)
      .eq('musharakah_tag', 'Musharakah')
      .eq('entry_type', 'Expense')
      .gte('transaction_date', `${txnMonth}-01`)
      .lt('transaction_date', txnNextMonthStart)

    const spentInCat = (monthExpenses || [])
      .filter((r: any) => {
        if (isVoidText(r.notes)) return false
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
      await createMusharakahApprovalIfNeeded({
        supabase: sb,
        farmId: auth.farm.id,
        poolId: activePool.id,
        approvalType: 'unbudgeted_expense_over_threshold',
        amount: unbudgetedExcess,
        reason: `Unbudgeted/excess ${mappedCat} expense (PKR ${unbudgetedExcess.toLocaleString()} over budget) on ${txnDate}`,
        relatedAnimalId: animalId,
        payload: {
          category: mappedCat,
          total_expense: amount,
          budget: budgetAmt,
          spent: spentInCat,
        },
        requestedBy: auth.user.id,
      })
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
      .select('entry_type, category, amount, notes')
      .eq('animal_id', animalId)
      .eq('musharakah_tag', 'Musharakah')

    let feedCost = 0
    let vaccineCost = 0
    let treatmentCost = 0
    for (const l of animalLogs || []) {
      if (l.entry_type !== 'Expense' || isVoidText(l.notes)) continue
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
      await createMusharakahApprovalIfNeeded({
        supabase: sb,
        farmId: auth.farm.id,
        poolId: activePool.id,
        approvalType: 'sale_in_loss',
        amount: lossAmount,
        reason: `Loss sale for ${targetAnimal.tag_id}: Sale PKR ${salePrice.toLocaleString()} vs Total Accumulated Cost PKR ${totalAccumulatedCost.toLocaleString()}`,
        relatedAnimalId: animalId,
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
        requestedBy: auth.user.id,
      })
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

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Musharakah Risk Disclaimer - Hamesha Dikhna Chahiye */}
        <div className="p-4 bg-slate-900 text-white rounded-2xl text-center text-xs font-bold tracking-wide">
          NO GUARANTEED CAPITAL&nbsp;&nbsp;•&nbsp;&nbsp;NO MINIMUM RETURN&nbsp;&nbsp;•&nbsp;&nbsp;GENUINE MUSHARAKAH RISK
        </div>

        {/* Pending Valuation Banner (Active whenever any contributed animal has valuation_pending = true) */}
        {metrics.hasPendingValuation && (
          <div className="p-4 bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl text-xs font-semibold">
            Total Capital &amp; Ownership % Final Valuation ke Baad Lock Honge. Abhi ke Figures Provisional Hain.
          </div>
        )}

        {/* Negative Cash In Hand Alert */}
        {metrics.poolCashInHand < 0 && (
          <div className="p-4 bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl text-xs font-bold">
            Alert: Pool Cash In Hand Negative hai (PKR {metrics.poolCashInHand.toLocaleString()}) — Pool ko aur Capital chahiye.
          </div>
        )}

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                {isPartner ? 'CAPITAL PARTNER (VIEW + APPROVALS)' : 'ADMIN MUSHARAKAH'}
              </span>
              <h1 className="text-2xl font-bold text-slate-900">{activePool.pool_name}</h1>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Ring-fenced Musharakah pool ({partnerSharePct}% Partner Pool / {founderSharePct}% Founder Profit) • Month: {selectedMonth} ({daysInMonth} days)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/musharakah/statement?month=${selectedMonth}`}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition"
            >
              📄 Monthly Statement
            </Link>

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

        {/* 3 Core Capital & Cash Boxes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">Pool Capital (Profit Ratio Base)</p>
            <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
              PKR {metrics.poolCapital.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Active partners cash only • {metrics.activePartners.length} active partner(s)
            </p>
          </div>

          <div
            className={`p-4 rounded-2xl border shadow-sm ${
              metrics.poolCashInHand < 0
                ? 'bg-rose-50 border-rose-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <p
              className={`text-xs ${
                metrics.poolCashInHand < 0 ? 'text-rose-800 font-bold' : 'text-slate-500'
              }`}
            >
              Pool Cash In Hand
            </p>
            <p
              className={`text-2xl font-bold font-mono mt-1 ${
                metrics.poolCashInHand < 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              PKR {metrics.poolCashInHand.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Pool Capital + Revenue - Expenses - Withdrawals (PKR {totalWithdrawals.toLocaleString()})
            </p>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <p className="text-xs text-slate-500">
              {isPartner ? 'Mera Hissa (Profit Share %)' : 'Total Capital (Ownership & Loss)'}
            </p>
            {isPartner ? (
              <>
                <p className="text-2xl font-bold font-mono text-amber-800 mt-1">
                  {meraHissaProfitPct.toFixed(2)}%
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Cash PKR {Number(currentPartnerRow?.cash || 0).toLocaleString()} ÷ Pool Capital PKR{' '}
                  {metrics.poolCapital.toLocaleString()}
                </p>
              </>
            ) : (
              <>
                <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
                  {metrics.totalCapital === null
                    ? 'TBD'
                    : `PKR ${metrics.totalCapital.toLocaleString()}`}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Pool Capital + Founder Livestock Agreed Value (PKR{' '}
                  {metrics.founderLivestockValuation.toLocaleString()})
                </p>
              </>
            )}
          </div>
        </div>

        {/* Section 1 (Outside Partner Table): Founder Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-900 text-white">
                Managing Partner / Founder
              </span>
              <h2 className="text-base font-bold text-slate-900 mt-1">
                Founder / Managing Partner ({farm.farm_name})
              </h2>
            </div>
            <span className="text-xs font-mono font-bold text-slate-700">
              Direct Profit Share: {founderSharePct}% Total Profit
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Livestock Contribution</p>
              <p className="text-base font-bold font-mono text-slate-900 mt-1">
                {metrics.hasPendingValuation
                  ? 'TBD'
                  : `PKR ${metrics.founderLivestockValuation.toLocaleString()}`}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Ownership % (Loss &amp; NAV)</p>
              <p className="text-base font-bold font-mono text-slate-900 mt-1">
                {metrics.founderOwnershipPct === null
                  ? 'TBD'
                  : `${metrics.founderOwnershipPct.toFixed(2)}%`}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Profit Share (Unrealized / Unpaid)</p>
              <p className="text-base font-bold font-mono text-emerald-700 mt-1">
                {founderSharePct}% Total Profit
              </p>
              <p className="text-[10px] text-slate-400">
                PKR {Math.round(metrics.founderDirectProfit).toLocaleString()}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">NAV Share (PKR)</p>
              <p className="text-base font-bold font-mono text-slate-900 mt-1">
                {metrics.founderNavShare === null
                  ? 'TBD'
                  : `PKR ${Math.round(metrics.founderNavShare).toLocaleString()}`}
              </p>
            </div>
          </div>
        </div>

        {/* Net Pool PnL (Unrealized) + Realized Distributable Profit (Clause 14) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Net Pool PnL (Unrealized) &amp; Realized Profit</h2>
            <span
              className={`px-3 py-1 rounded-full text-xs font-mono font-bold border ${
                realizedDistributablePnL >= 0
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              Realized PnL ({soldAnimals.length} Sold): {realizedDistributablePnL >= 0 ? '+' : ''}PKR{' '}
              {Math.round(realizedDistributablePnL).toLocaleString()}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200">
              <p className="text-[11px] font-semibold text-emerald-900">
                Realized Distributable PnL (Clause 14)
              </p>
              <p className="text-lg font-bold font-mono text-emerald-800 mt-1">
                {realizedDistributablePnL >= 0 ? '+' : ''}PKR{' '}
                {Math.round(realizedDistributablePnL).toLocaleString()}
              </p>
              <p className="text-[10px] text-emerald-700 mt-0.5">
                Sold Sale Revenue (PKR {realizedRevenueTotal.toLocaleString()}) − Accumulated Cost (PKR{' '}
                {Math.round(realizedAccumulatedCostTotal).toLocaleString()})
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-semibold text-slate-600">Total Payouts / Withdrawals</p>
              <p className="text-lg font-bold font-mono text-slate-900 mt-1">
                PKR {totalWithdrawals.toLocaleString()}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {withdrawalList.length} withdrawal/payout record(s)
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-semibold text-slate-600">Net Pool PnL (Unrealized)</p>
              <p className="text-lg font-bold font-mono text-slate-900 mt-1">
                PKR {metrics.netPoolPnL.toLocaleString()}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Revenue − Operating Expense (Purchase excluded)
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-700 font-mono">
            Total Revenue: PKR {metrics.totalRevenue.toLocaleString()}
          </p>
          <p className="text-xs text-slate-700 font-mono">
            Operating Expense: PKR {metrics.operatingExpense.toLocaleString()} (Feed + Vaccine + Treatment + Caretaker + Transport)
          </p>
          <p className="text-xs text-slate-700 font-mono">
            Animal Purchase (Capital, PnL me Nahi): PKR {metrics.purchaseExpense.toLocaleString()}
          </p>
          <p className="text-xs font-bold text-slate-900 font-mono">
            Net Pool PnL (Unrealized): PKR {metrics.netPoolPnL.toLocaleString()} = Revenue - Operating Expense
          </p>
          <p className="text-xs text-emerald-800 font-mono">
            Partner Pool Profit ({partnerSharePct}%): PKR {Math.round(metrics.partnerPoolProfit).toLocaleString()} — Unpaid
          </p>
          <p className="text-xs text-slate-800 font-mono">
            Founder Direct Profit ({founderSharePct}%): PKR {Math.round(metrics.founderDirectProfit).toLocaleString()} — Unpaid
          </p>
          <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
            Distributable Profit sirf Realized Cash Sale se hoga (Clause 14).
            Zinda Janwar ki Kharidari Loss nahi hai, wo NAV me Asset hai.
          </p>
        </div>

        {/* NAV Card (Clause 16) + Realized vs Unrealized P&L Note */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Net Asset Value (NAV) — Clause 16
              </h2>
              <p className="text-[11px] text-slate-500">
                NAV = Pool Cash In Hand + Active Musharakah Livestock + Other Assets − Liabilities
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-slate-500">Current Pool NAV</p>
              <p className="text-xl font-bold font-mono text-slate-900">
                PKR {Math.round(metrics.nav).toLocaleString()}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Cash In Hand</p>
              <p
                className={`text-sm font-bold font-mono mt-1 ${
                  metrics.poolCashInHand < 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                PKR {metrics.poolCashInHand.toLocaleString()}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Active Livestock</p>
              <p className="text-sm font-bold font-mono text-slate-900 mt-1">
                PKR {metrics.activeMusharakahLivestockValue.toLocaleString()}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Other Assets</p>
              <p className="text-sm font-bold font-mono text-slate-900 mt-1">
                PKR {metrics.otherAssets.toLocaleString()}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Liabilities</p>
              <p className="text-sm font-bold font-mono text-slate-900 mt-1">
                PKR {metrics.liabilities.toLocaleString()}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
              <p className="text-[11px] text-amber-900">Caretaker / Head / Day</p>
              <p className="text-sm font-bold font-mono text-amber-950 mt-1">
                PKR {Math.round(caretakerPerAnimalPerDay).toLocaleString()}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
            NAV me Livestock Valuation shamil hai. Distributable Profit sirf Realized Cash Sale se hoga (Clause 14).
          </p>
        </div>

        {/* Musharakah Animals Roster (Transparency for Admin & Partner) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Musharakah Pool Animals</h2>
              <p className="text-[11px] text-slate-500">
                All animals tagged under Musharakah in this pool ({activeAnimals.length} active / {animals.length} total)
              </p>
            </div>
            <span className="text-xs font-mono text-slate-600">
              Active Value: PKR {metrics.activeMusharakahLivestockValue.toLocaleString()}
            </span>
          </div>

          {animals.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Tag ID</th>
                    <th className="py-3 px-4">Species &amp; Breed</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Valuation / Cost</th>
                    <th className="py-3 px-4">Valuation Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {animals.map((a: any) => {
                    const val =
                      Number(a.agreed_valuation || 0) > 0
                        ? Number(a.agreed_valuation)
                        : Number(a.cost_basis || 0)
                    const st = String(a.status || 'Active')
                    return (
                      <tr key={a.id}>
                        <td className="py-3 px-4 font-mono font-bold text-slate-900">{a.tag_id}</td>
                        <td className="py-3 px-4 text-slate-700">
                          {a.species} {a.breed_name ? `• ${a.breed_name}` : ''}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                              st === 'Active' || st === 'Alive'
                                ? 'bg-emerald-100 text-emerald-800'
                                : st === 'Sold'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {st}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                          {a.valuation_pending ? 'Pending' : `PKR ${val.toLocaleString()}`}
                        </td>
                        <td className="py-3 px-4 text-slate-500">
                          {a.valuation_pending
                            ? 'Provisional (Valuation Pending)'
                            : Number(a.agreed_valuation || 0) > 0
                            ? 'Agreed Valuation'
                            : 'Purchase Cost Basis'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-400">
              No Musharakah animals in this pool yet.
            </div>
          )}
        </div>

        {/* Section 2: Per-Partner Breakdown Table (ONLY musharakah_partners WHERE status = 'active') */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Per-Partner Capital, Ownership &amp; NAV Share
              </h2>
              <p className="text-[11px] text-slate-500">
                Active Capital Partners only (Founder is shown separately above; rare founder_as_partner cash rows appear separately for their cash contribution)
              </p>
            </div>
            <span className="text-xs text-slate-500">
              {metrics.partnerBreakdowns.length} active row(s)
            </span>
          </div>

          {metrics.partnerBreakdowns.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Partner</th>
                    <th className="py-3 px-4">Cash Contributed</th>
                    <th className="py-3 px-4">Ownership % (Loss / NAV)</th>
                    <th className="py-3 px-4">Profit Share % (Pool)</th>
                    <th className="py-3 px-4">Profit Share (Unrealized / Unpaid)</th>
                    <th className="py-3 px-4">NAV Share (PKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {metrics.partnerBreakdowns.map((p: any) => (
                    <tr key={p.id}>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{p.partner_name}</div>
                        {p.role === 'founder_as_partner' && (
                          <span className="inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                            founder_as_partner (Cash Hat Only)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-800">
                        PKR {p.cash.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-800">
                        {p.ownershipPct === null ? 'TBD' : `${p.ownershipPct.toFixed(2)}%`}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-800">
                        {p.profitSharePct.toFixed(2)}%
                      </td>
                      <td className="py-3 px-4 font-mono text-emerald-700">
                        PKR {Math.round(p.profitShareAmount).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">
                        {p.navShare === null
                          ? 'TBD'
                          : `PKR ${Math.round(p.navShare).toLocaleString()}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-400">
              No active Capital Partners in this pool yet.
            </div>
          )}

          <div className="px-6 py-3 bg-slate-50 border-t border-slate-100">
            <p className="text-[11px] text-slate-500">
              NO GUARANTEED CAPITAL • NO MINIMUM RETURN • GENUINE MUSHARAKAH RISK — Profit/Loss Actual Performance pe hoga, koi Fixed Return ka Wada nahi hai.
            </p>
          </div>
        </div>

        {/* Admin: Pool Settings, Add Capital Partner, Manage Partner Roster & Record Payouts */}
        {isAdmin && (
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-6">
            {/* Pool Settings */}
            <div className="space-y-3 pb-5 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">Musharakah Pool Settings</h2>
              <form
                action={updatePoolSettings}
                className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
              >
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Pool Name
                  </label>
                  <input
                    name="pool_name"
                    type="text"
                    required
                    defaultValue={activePool.pool_name}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Partner Share %
                  </label>
                  <input
                    name="partner_profit_share_pct"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    required
                    defaultValue={partnerSharePct}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Founder Share %
                  </label>
                  <input
                    name="founder_profit_share_pct"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    required
                    defaultValue={founderSharePct}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Caretaker Wage / Mo
                  </label>
                  <input
                    name="monthly_caretaker_wage"
                    type="number"
                    min="0"
                    step="1"
                    defaultValue={monthlyCaretakerWage}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Other Assets (PKR)
                  </label>
                  <input
                    name="other_assets_value"
                    type="number"
                    min="0"
                    step="1"
                    defaultValue={Number(activePool.other_assets_value || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Liabilities (PKR)
                  </label>
                  <input
                    name="liabilities_amount"
                    type="number"
                    min="0"
                    step="1"
                    defaultValue={Number(activePool.liabilities_amount || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-3 lg:col-span-6 flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold"
                  >
                    Save Pool Settings
                  </button>
                </div>
              </form>
            </div>

            <div className="space-y-4">
              <h2 className="text-sm font-bold text-slate-900">Add Capital Partner</h2>
              <form
                action={addMusharakahPartner}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2"
              >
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
                <select
                  name="partner_role"
                  defaultValue="capital_partner"
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="capital_partner">capital_partner</option>
                  <option value="founder_as_partner">founder_as_partner (Cash)</option>
                </select>
                <button
                  type="submit"
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold"
                >
                  + Add Partner
                </button>
              </form>

              <p className="text-[11px] text-slate-500">
                NO GUARANTEED CAPITAL • NO MINIMUM RETURN • GENUINE MUSHARAKAH RISK — Profit/Loss Actual Performance pe hoga, koi Fixed Return ka Wada nahi hai.
              </p>

              {partnerList.length > 0 && (
                <div className="pt-4 border-t border-slate-100 divide-y divide-slate-100">
                  {partnerList.map((p: any) => {
                    const st = String(p.status || 'invited').toLowerCase()
                    return (
                      <div
                        key={p.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              {p.partner_name}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                st === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : st === 'invited'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {p.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.email} • Cash:{' '}
                            <strong className="font-mono text-slate-800">
                              PKR {Number(p.cash_contributed || 0).toLocaleString()}
                            </strong>
                          </p>
                        </div>

                        <form action={updatePartnerStatus} className="flex items-center gap-2">
                          <input type="hidden" name="partner_id" value={p.id} />
                          <select
                            name="status"
                            defaultValue={st}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                          >
                            <option value="invited">invited</option>
                            <option value="active">active</option>
                            <option value="suspended">suspended</option>
                            <option value="exited">exited</option>
                          </select>
                          <button
                            type="submit"
                            className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold"
                          >
                            Update
                          </button>
                        </form>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Record Profit Payout / Withdrawal */}
            <div className="pt-5 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Record Profit Payout / Withdrawal
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  Total Paid Out: PKR {totalWithdrawals.toLocaleString()}
                </span>
              </div>

              <form
                action={recordWithdrawal}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2"
              >
                <select
                  name="partner_id"
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white"
                >
                  <option value="">Pool / General Payout</option>
                  {partnerList.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.partner_name} ({p.status})
                    </option>
                  ))}
                </select>
                <input
                  name="amount"
                  type="number"
                  min="1"
                  required
                  placeholder="Payout Amount (PKR)"
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
                />
                <input
                  name="withdrawal_date"
                  type="date"
                  defaultValue={todayStr}
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
                <input
                  name="notes"
                  type="text"
                  placeholder="Realized profit distribution / notes..."
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold"
                >
                  + Log Payout
                </button>
              </form>

              {withdrawalList.length > 0 && (
                <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto pt-2">
                  {withdrawalList.map((w: any) => (
                    <div
                      key={w.id}
                      className="py-2 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="text-slate-700">
                        {w.notes || 'Profit Payout'}{' '}
                        <span className="font-mono text-[11px] text-slate-400 ml-1">
                          ({formatDateDDMMYYYY(w.withdrawal_date)})
                        </span>
                      </span>
                      <span className="font-mono font-bold text-rose-700">
                        -PKR {Number(w.amount || 0).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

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