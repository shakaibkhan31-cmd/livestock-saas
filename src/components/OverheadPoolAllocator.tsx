'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { computeWeightedAnimalsForPool, formatDateDDMMYYYY } from '@/utils/breakeven'
import { isActiveStatus, normalizeText, SPECIES_OPTIONS } from '@/utils/financesHelpers'

type PoolAnimal = {
  id: string
  tag_id: string
  species?: string | null
  ownership?: string | null
  status?: string | null
  acquisition_date?: string | null
}

export default function OverheadPoolAllocator({
  animals,
  latestWeightByAnimal,
  pendingNonFeedAllocationPool,
  totalNonFeedExpense,
  alreadyAllocatedNonFeedExpense,
  todayStr,
  allocateAction,
}: {
  animals: PoolAnimal[]
  latestWeightByAnimal: Record<string, number>
  pendingNonFeedAllocationPool: number
  totalNonFeedExpense: number
  alreadyAllocatedNonFeedExpense: number
  todayStr: string
  allocateAction: (formData: FormData) => void | Promise<void>
}) {
  const [selectedSpecies, setSelectedSpecies] = useState<string>('Goat')
  const [poolAmountInput, setPoolAmountInput] = useState<string>(
    pendingNonFeedAllocationPool > 0 ? String(pendingNonFeedAllocationPool) : ''
  )
  const [allocationDate, setAllocationDate] = useState<string>(todayStr)

  const isSharedPool = selectedSpecies === 'Shared (All Species)'

  const weightedAnimals = useMemo(() => {
    const matching = (animals || [])
      .filter(a => {
        if (!isActiveStatus(a.status)) return false
        if (isSharedPool) return true
        return normalizeText(a.species || 'Goat') === normalizeText(selectedSpecies)
      })
      .map(a => ({
        ...a,
        species: a.species || 'Goat',
      }))

    return computeWeightedAnimalsForPool(matching, latestWeightByAnimal, allocationDate)
  }, [animals, isSharedPool, selectedSpecies, latestWeightByAnimal, allocationDate])

  const totalWeight = useMemo(
    () => weightedAnimals.reduce((sum, a) => sum + a.effectiveWeight, 0),
    [weightedAnimals]
  )

  const effectivePoolAmount = useMemo(() => {
    const parsed = parseFloat(poolAmountInput)
    if (!isNaN(parsed) && parsed > 0) return Math.round(parsed)
    return pendingNonFeedAllocationPool
  }, [poolAmountInput, pendingNonFeedAllocationPool])

  const previewLabelSpecies = isSharedPool ? 'Shared (All Species)' : selectedSpecies

  return (
    <div
      id="breakeven-sync"
      className="bg-white p-5 sm:p-6 rounded-2xl border border-amber-200 shadow-sm space-y-4 scroll-mt-6"
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-amber-100 text-amber-900 border border-amber-300">
              Non-Feed Overhead Pool (Already Allocated Excluded)
            </span>
            <span className="text-xs font-mono text-slate-500">
              {previewLabelSpecies} Active Preview (Self + Palai):{' '}
              <strong>{weightedAnimals.length}</strong> animals • Total Weightage:{' '}
              <strong>{totalWeight.toFixed(1)}</strong>
            </span>
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Non-Feed Overhead Share Allocation (Excludes Feed &amp; Already Allocated Shares)
          </h2>
          <p className="text-xs text-slate-500 max-w-2xl">
            Pending unallocated non-feed expenses:{' '}
            <strong className="font-mono text-rose-700">
              Rs. {pendingNonFeedAllocationPool.toLocaleString()}
            </strong>{' '}
            (Shared non-feed total:{' '}
            <span className="font-mono">Rs. {totalNonFeedExpense.toLocaleString()}</span> − Already
            allocated:{' '}
            <span className="font-mono">Rs. {alreadyAllocatedNonFeedExpense.toLocaleString()}</span>
            ). Allocation does not increase farm-level expenses or reduce Net Profit again.
          </p>
        </div>

        <form
          action={allocateAction}
          className="flex flex-wrap items-end gap-2.5 bg-amber-50/70 p-3.5 rounded-xl border border-amber-200"
        >
          <div>
            <label className="block text-[10px] font-bold uppercase text-amber-900 mb-1">
              Target Species
            </label>
            <select
              name="allocate_species"
              value={selectedSpecies}
              onChange={e => setSelectedSpecies(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-semibold text-slate-900"
            >
              {SPECIES_OPTIONS.map(sp => (
                <option key={sp} value={sp}>
                  {sp}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-amber-900 mb-1">
              Pool Amount (PKR)
            </label>
            <input
              name="custom_amount"
              type="number"
              min="1"
              step="1"
              value={poolAmountInput}
              onChange={e => setPoolAmountInput(e.target.value)}
              placeholder={String(pendingNonFeedAllocationPool || 0)}
              className="w-28 px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-mono font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-amber-900 mb-1">
              Period Label
            </label>
            <input
              name="period_label"
              type="text"
              defaultValue="Non-Feed Overhead Nov 2026"
              className="w-36 px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-amber-900 mb-1">
              Entry Date
            </label>
            <input
              name="allocation_date"
              type="date"
              required
              value={allocationDate}
              onChange={e => setAllocationDate(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={weightedAnimals.length === 0 || pendingNonFeedAllocationPool <= 0}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white font-bold rounded-lg text-xs shadow-xs transition"
          >
            ⚖️ Allocate Non-Feed Share
          </button>
        </form>
      </div>

      {weightedAnimals.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
          {weightedAnimals.map(a => {
            const ratio = totalWeight > 0 ? a.effectiveWeight / totalWeight : 0
            const previewShare = Math.round(effectivePoolAmount * ratio)
            return (
              <div
                key={a.id}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs"
              >
                <div>
                  <Link
                    href={`/animals/${a.id}`}
                    className="font-mono font-bold text-slate-900 hover:text-indigo-600"
                  >
                    {a.tag_id}
                  </Link>
                  <span className="text-[11px] text-slate-500 ml-1.5">
                    ({a.species || 'Goat'} •{' '}
                    {a.weightSource === 'Logged'
                      ? `${a.rawWeight} kg`
                      : `${a.weightSource}: ${a.effectiveWeight}`}{' '}
                    • Acq: {formatDateDDMMYYYY(a.acqStr)} • {(ratio * 100).toFixed(1)}%)
                  </span>
                </div>
                <span className="font-mono font-bold text-rose-700">
                  +Rs. {previewShare.toLocaleString()}
                </span>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-xs text-slate-400 pt-2 border-t border-slate-100">
          No active animals match {previewLabelSpecies} for {formatDateDDMMYYYY(allocationDate)}.
        </p>
      )}
    </div>
  )
}