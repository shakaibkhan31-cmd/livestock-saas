import type { SupabaseClient } from '@supabase/supabase-js'

export type MusharakahTag = 'Musharakah' | 'Palai' | 'Self' | 'Other'

export type MusharakahBudgetCategory =
  | 'Feed'
  | 'Vaccine'
  | 'Caretaker'
  | 'Transport'
  | 'Other'

export const MUSHARAKAH_BUDGET_CATEGORIES: MusharakahBudgetCategory[] = [
  'Feed',
  'Vaccine',
  'Caretaker',
  'Transport',
  'Other',
]

export const PURCHASE_APPROVAL_THRESHOLD_PKR = 65000
export const UNBUDGETED_EXPENSE_THRESHOLD_PKR = 3000

export function isVoidText(val?: string | null): boolean {
  const upper = String(val || '').trim().toUpperCase()
  return upper.startsWith('[VOID]') || upper.startsWith('VOID:')
}

export function normalizeMusharakahTag(raw?: string | null): MusharakahTag {
  const val = String(raw || '').trim()
  if (val === 'Musharakah' || val === 'Palai' || val === 'Self' || val === 'Other') {
    return val
  }
  return 'Self'
}

export function getDaysInYearMonth(ym: string): number {
  const [yStr, mStr] = String(ym).split('-')
  const year = parseInt(yStr || '2026', 10)
  const month = parseInt(mStr || '1', 10)
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) return 30
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Per-Day, Per-Head, Equal Split Caretaker Formula:
 * Per Animal Per Day = Monthly Caretaker Wage / (Days in Month x Average Musharakah Animals)
 */
export function calculateCaretakerPerAnimalPerDay({
  monthlyCaretakerWage,
  daysInMonth,
  averageMusharakahAnimals,
}: {
  monthlyCaretakerWage: number
  daysInMonth: number
  averageMusharakahAnimals: number
}): number {
  const wage = Math.max(0, Number(monthlyCaretakerWage) || 0)
  const days = Math.max(1, Number(daysInMonth) || 30)
  const avgAnimals = Math.max(0, Number(averageMusharakahAnimals) || 0)
  if (wage <= 0 || avgAnimals <= 0) return 0
  return wage / (days * avgAnimals)
}

export function calculateAllocatedCaretakerCost({
  monthlyCaretakerWage,
  daysInMonth,
  averageMusharakahAnimals,
  daysHeld,
}: {
  monthlyCaretakerWage: number
  daysInMonth: number
  averageMusharakahAnimals: number
  daysHeld: number
}): number {
  const perDay = calculateCaretakerPerAnimalPerDay({
    monthlyCaretakerWage,
    daysInMonth,
    averageMusharakahAnimals,
  })
  const held = Math.max(0, Number(daysHeld) || 0)
  return Math.round(perDay * held)
}

/**
 * Total Accumulated Cost for Sale in Loss:
 * Purchase Price / Agreed Value + Feed + Vaccine + Treatment + Caretaker
 */
export function calculateMusharakahAccumulatedCost({
  purchaseOrAgreedCost,
  feedCost,
  vaccineCost,
  treatmentCost,
  caretakerCost,
}: {
  purchaseOrAgreedCost: number
  feedCost: number
  vaccineCost: number
  treatmentCost: number
  caretakerCost: number
}): number {
  return (
    Math.max(0, Number(purchaseOrAgreedCost) || 0) +
    Math.max(0, Number(feedCost) || 0) +
    Math.max(0, Number(vaccineCost) || 0) +
    Math.max(0, Number(treatmentCost) || 0) +
    Math.max(0, Number(caretakerCost) || 0)
  )
}

export interface MusharakahPartnerRow {
  id: string
  partner_name: string
  email?: string | null
  cash_contributed: number | string
  status?: string | null
  role?: string | null
}

export interface MusharakahAnimalRow {
  id: string
  tag_id?: string | null
  musharakah_tag?: string | null
  status?: string | null
  is_musharakah_contribution?: boolean | null
  agreed_valuation?: number | string | null
  valuation_pending?: boolean | null
  cost_basis?: number | string | null
}

export interface MusharakahFinancialRow {
  entry_type?: string | null
  category?: string | null
  amount?: number | string | null
  notes?: string | null
  transaction_date?: string | null
}

export function calculateMusharakahPoolMetrics({
  partners,
  animals,
  financialLogs,
  otherAssetsValue = 0,
  liabilitiesAmount = 0,
  withdrawalsAmount = 0,
  partnerProfitSharePct = 70,
  founderProfitSharePct = 30,
}: {
  partners: MusharakahPartnerRow[]
  animals: MusharakahAnimalRow[]
  financialLogs: MusharakahFinancialRow[]
  otherAssetsValue?: number
  liabilitiesAmount?: number
  withdrawalsAmount?: number
  partnerProfitSharePct?: number
  founderProfitSharePct?: number
}) {
  // Fix 1: Exclude pure 'founder' role; allow active partners (including 'founder_as_partner')
  const activePartners = (partners || []).filter(p => {
    const st = String(p.status || '').trim().toLowerCase()
    const r = String(p.role || '').trim().toLowerCase()
    return st === 'active' && r !== 'founder'
  })

  const poolCapital = activePartners.reduce(
    (sum, p) => sum + Math.max(0, Number(p.cash_contributed) || 0),
    0
  )

  const founderContributedAnimals = (animals || []).filter(a =>
    Boolean(a.is_musharakah_contribution)
  )
  const hasPendingValuation = founderContributedAnimals.some(a =>
    Boolean(a.valuation_pending)
  )

  const founderLivestockValuation = founderContributedAnimals.reduce(
    (sum, a) => sum + Math.max(0, Number(a.agreed_valuation) || 0),
    0
  )

  const totalCapital = hasPendingValuation ? null : poolCapital + founderLivestockValuation

  let totalRevenue = 0
  let totalExpense = 0
  for (const log of financialLogs || []) {
    if (isVoidText(log.notes)) continue
    const amt = Math.max(0, Number(log.amount) || 0)
    if (log.entry_type === 'Revenue') totalRevenue += amt
    else if (log.entry_type === 'Expense') totalExpense += amt
  }

  const withdrawals = Math.max(0, Number(withdrawalsAmount) || 0)
  const poolCashInHand = poolCapital + totalRevenue - totalExpense - withdrawals

  // Fix 2: Enforce musharakah_tag === 'Musharakah' and Active/Alive status for NAV livestock
  const activeMusharakahLivestockValue = (animals || [])
    .filter(a => {
      const tag = String(a.musharakah_tag || '').trim()
      const st = String(a.status || '').trim()
      return tag === 'Musharakah' && (st === 'Active' || st === 'Alive')
    })
    .reduce((sum, a) => {
      const val = a.is_musharakah_contribution
        ? Number(a.agreed_valuation) || 0
        : Number(a.cost_basis) || 0
      return sum + Math.max(0, val)
    }, 0)

  const otherAssets = Math.max(0, Number(otherAssetsValue) || 0)
  const liabilities = Math.max(0, Number(liabilitiesAmount) || 0)

  const nav = poolCashInHand + activeMusharakahLivestockValue + otherAssets - liabilities

  // Fix 3: Separate Animal Purchase from Operating PnL so live animal purchases don't show as PnL loss
  const purchaseExpense = (financialLogs || [])
    .filter(
      l =>
        !isVoidText(l.notes) &&
        l.entry_type === 'Expense' &&
        String(l.category || '').trim().toLowerCase() === 'animal purchase'
    )
    .reduce((sum, l) => sum + Math.max(0, Number(l.amount) || 0), 0)

  const operatingExpense = Math.max(0, totalExpense - purchaseExpense)
  const netPoolPnL = totalRevenue - operatingExpense
  const partnerPoolProfit =
    netPoolPnL > 0 ? (netPoolPnL * Number(partnerProfitSharePct || 70)) / 100 : 0
  const founderDirectProfit =
    netPoolPnL > 0 ? (netPoolPnL * Number(founderProfitSharePct || 30)) / 100 : 0

  const founderOwnershipPct =
    totalCapital && totalCapital > 0
      ? (founderLivestockValuation / totalCapital) * 100
      : null
  const founderNavShare =
    founderOwnershipPct !== null ? (founderOwnershipPct / 100) * nav : null

  const partnerBreakdowns = activePartners.map(p => {
    const cash = Math.max(0, Number(p.cash_contributed) || 0)
    const ownershipPct =
      totalCapital && totalCapital > 0 ? (cash / totalCapital) * 100 : null
    const profitSharePct = poolCapital > 0 ? (cash / poolCapital) * 100 : 0
    const profitShareAmount = (profitSharePct / 100) * partnerPoolProfit
    const navShare = ownershipPct !== null ? (ownershipPct / 100) * nav : null

    return {
      ...p,
      cash,
      ownershipPct,
      profitSharePct,
      profitShareAmount,
      navShare,
    }
  })

  return {
    activePartners,
    poolCapital,
    founderLivestockValuation,
    hasPendingValuation,
    totalCapital,
    totalRevenue,
    totalExpense,
    purchaseExpense,
    operatingExpense,
    withdrawals,
    poolCashInHand,
    activeMusharakahLivestockValue,
    otherAssets,
    liabilities,
    nav,
    netPoolPnL,
    partnerPoolProfit,
    founderDirectProfit,
    founderOwnershipPct,
    founderNavShare,
    partnerBreakdowns,
  }
}

export async function createMusharakahApprovalIfNeeded({
  supabase,
  farmId,
  poolId,
  approvalType,
  amount,
  reason,
  supportingEvidence,
  relatedAnimalId,
  payload,
  requestedBy,
}: {
  supabase: SupabaseClient
  farmId: string
  poolId: string
  approvalType:
    | 'purchase_over_threshold'
    | 'unbudgeted_expense_over_threshold'
    | 'sale_in_loss'
  amount: number
  reason: string
  supportingEvidence?: string | null
  relatedAnimalId?: string | null
  payload?: Record<string, any>
  requestedBy?: string | null
}) {
  const amt = Math.max(0, Number(amount) || 0)
  if (approvalType === 'purchase_over_threshold' && amt < PURCHASE_APPROVAL_THRESHOLD_PKR)
    return { data: null, error: null } as any
  if (approvalType === 'unbudgeted_expense_over_threshold' && amt < UNBUDGETED_EXPENSE_THRESHOLD_PKR)
    return { data: null, error: null } as any

  if (relatedAnimalId) {
    const { data: existing } = await supabase
      .from('musharakah_approvals')
      .select('id')
      .eq('farm_id', farmId)
      .eq('pool_id', poolId)
      .eq('related_animal_id', relatedAnimalId)
      .eq('approval_type', approvalType)
      .eq('status', 'pending')
      .maybeSingle()
    if (existing) return { data: existing, error: null } as any
  }

  return supabase.from('musharakah_approvals').insert([
    {
      farm_id: farmId,
      pool_id: poolId,
      musharakah_tag: 'Musharakah',
      approval_type: approvalType,
      amount: Math.max(0, Number(amount) || 0),
      reason,
      supporting_evidence: supportingEvidence || null,
      status: 'pending',
      related_animal_id: relatedAnimalId || null,
      payload: payload || {},
      requested_by: requestedBy || null,
    },
  ])
}