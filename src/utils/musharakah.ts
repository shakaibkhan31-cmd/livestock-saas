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
  if (approvalType === 'purchase_over_threshold' && amt < 65000) return { data: null, error: null } as any
  if (approvalType === 'unbudgeted_expense_over_threshold' && amt < 3000) return { data: null, error: null } as any

  // Duplicate Pending check — ek hi janwar ka dobara Approval mat banao
  if (relatedAnimalId) {
    const { data: existing } = await supabase.from('musharakah_approvals').select('id').eq('farm_id', farmId).eq('pool_id', poolId).eq('related_animal_id', relatedAnimalId).eq('approval_type', approvalType).eq('status', 'pending').maybeSingle()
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