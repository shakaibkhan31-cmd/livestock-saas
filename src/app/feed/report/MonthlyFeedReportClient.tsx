'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

type FeedLogRow = {
  id: string
  target_species?: string | null
  entry_type?: string | null
  feed_type?: string | null
  quantity_kg?: number | null
  total_cost?: number | null
  log_date?: string | null
  notes?: string | null
  is_allocated?: boolean | null
}

type AnimalRow = {
  id: string
  tag_id: string
  species: string
  status?: string | null
  acquisition_date?: string | null
  exit_date?: string | null
}

interface MonthlyFeedReportClientProps {
  farmName: string
  todayStr: string
  initialMonth: string // YYYY-MM
  initialSpecies: string
  allFeedLogs: FeedLogRow[]
  allAnimals: AnimalRow[]
  animalsErrorMessage?: string
}

const SPECIES_OPTIONS = [
  'All',
  'Goat',
  'Sheep',
  'Cattle',
  'Buffalo',
  'Chicken',
  'Rabbit',
  'Horse',
  'Dog',
  'Quail',
  'Shared (All Species)',
]

function normalizeDateOnly(input?: string | null): string {
  if (!input) return ''
  const raw = String(input).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10)
  }
  const d = new Date(raw)
  if (isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function isWriteOffLog(notes?: string | null): boolean {
  return String(notes || '').trim().toLowerCase().startsWith('write-off:')
}

function formatDateDDMMYYYY(dateInput?: string | null): string {
  if (!dateInput) return 'N/A'
  const datePart = normalizeDateOnly(dateInput) || String(dateInput).split('T')[0]
  const parts = datePart.split('-')
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`
  }
  return datePart
}

function formatMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  if (!year || !month) return ym
  const d = new Date(Date.UTC(year, month - 1, 1))
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d)
}

function getMonthBounds(ym: string): {
  monthStart: string
  monthEnd: string
  daysInMonth: number
} {
  const [yStr, mStr] = ym.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const mm = String(month).padStart(2, '0')
  const dd = String(lastDay).padStart(2, '0')
  return {
    monthStart: `${year}-${mm}-01`,
    monthEnd: `${year}-${mm}-${dd}`,
    daysInMonth: lastDay,
  }
}

function isAnimalActiveInMonth(
  animal: AnimalRow,
  monthStart: string,
  monthEnd: string,
  targetSpeciesFilter: string
): boolean {
  const filterNorm = targetSpeciesFilter.trim().toLowerCase()
  const animalSpeciesNorm = String(animal.species || 'goat').trim().toLowerCase()

  if (filterNorm !== 'all' && filterNorm !== 'shared (all species)') {
    if (animalSpeciesNorm !== filterNorm) return false
  }

  const acq = normalizeDateOnly(animal.acquisition_date)
  if (acq && acq > monthEnd) return false

  const statusNorm = String(animal.status || 'Active').trim().toLowerCase()
  if (statusNorm !== 'active') {
    const exitDate = normalizeDateOnly(animal.exit_date)
    if (!exitDate || exitDate < monthStart) return false
  }

  return true
}

export default function MonthlyFeedReportClient({
  farmName,
  todayStr,
  initialMonth,
  initialSpecies,
  allFeedLogs,
  allAnimals,
  animalsErrorMessage = '',
}: MonthlyFeedReportClientProps) {
  const router = useRouter()
  const [selectedMonth, setSelectedMonth] = useState(initialMonth)
  const [selectedSpecies, setSelectedSpecies] = useState(initialSpecies)
  const [showDailyLogs, setShowDailyLogs] = useState(true)

  const handleFilterChange = (nextMonth: string, nextSpecies: string) => {
    setSelectedMonth(nextMonth)
    setSelectedSpecies(nextSpecies)
    const params = new URLSearchParams()
    if (nextMonth) params.set('month', nextMonth)
    if (nextSpecies && nextSpecies !== 'All') params.set('species', nextSpecies)
    const qs = params.toString()
    router.replace(qs ? `/feed/report?${qs}` : '/feed/report', { scroll: false })
  }

  const { monthStart, monthEnd, daysInMonth } = useMemo(
    () => getMonthBounds(selectedMonth),
    [selectedMonth]
  )

  const effectiveDaysElapsed = useMemo(() => {
    if (todayStr < monthStart) return daysInMonth
    if (todayStr > monthEnd) return daysInMonth
    const dayNum = Number(todayStr.split('-')[2]) || daysInMonth
    return Math.max(1, dayNum)
  }, [todayStr, monthStart, monthEnd, daysInMonth])

  // Filter logs by species
  const speciesLogs = useMemo(() => {
    const filterNorm = selectedSpecies.trim().toLowerCase()
    return allFeedLogs.filter(log => {
      if (filterNorm === 'all') return true
      return String(log.target_species || 'Goat').trim().toLowerCase() === filterNorm
    })
  }, [allFeedLogs, selectedSpecies])

  // Active animals during the selected month
  const activeHeadCountInMonth = useMemo(() => {
    return allAnimals.filter(a =>
      isAnimalActiveInMonth(a, monthStart, monthEnd, selectedSpecies)
    ).length
  }, [allAnimals, selectedSpecies, monthStart, monthEnd])

  // Item-wise Opening, Purchased, Consumed, Write-Off, Closing
  const itemRows = useMemo(() => {
    type ItemAcc = {
      key: string
      species: string
      feedType: string
      openingKg: number
      purchasedKg: number
      purchasedCost: number
      consumedKg: number
      consumedCost: number
      writeOffKg: number
      writeOffCost: number
      closingKg: number
      allTimePurchKg: number
      allTimePurchCost: number
    }

    const map: Record<string, ItemAcc> = {}

    speciesLogs.forEach(log => {
      const sp = String(log.target_species || 'Goat').trim()
      const ft = String(log.feed_type || 'General Feed').trim()
      const key = `${sp.toLowerCase()}__${ft.toLowerCase()}`
      const dateStr = normalizeDateOnly(log.log_date)
      if (!dateStr) return

      if (!map[key]) {
        map[key] = {
          key,
          species: sp,
          feedType: ft,
          openingKg: 0,
          purchasedKg: 0,
          purchasedCost: 0,
          consumedKg: 0,
          consumedCost: 0,
          writeOffKg: 0,
          writeOffCost: 0,
          closingKg: 0,
          allTimePurchKg: 0,
          allTimePurchCost: 0,
        }
      }

      const qty = Number(log.quantity_kg) || 0
      const cost = Number(log.total_cost) || 0
      const isPurchase = log.entry_type === 'Purchase' || !log.entry_type
      const isWriteOff = !isPurchase && isWriteOffLog(log.notes)

      if (isPurchase && dateStr <= monthEnd) {
        map[key].allTimePurchKg += qty
        map[key].allTimePurchCost += cost
      }

      if (dateStr < monthStart) {
        if (isPurchase) {
          map[key].openingKg += qty
        } else {
          map[key].openingKg -= qty
        }
      } else if (dateStr >= monthStart && dateStr <= monthEnd) {
        if (isPurchase) {
          map[key].purchasedKg += qty
          map[key].purchasedCost += cost
        } else if (isWriteOff) {
          map[key].writeOffKg += qty
          map[key].writeOffCost += cost
        } else {
          map[key].consumedKg += qty
          map[key].consumedCost += cost
        }
      }
    })

    return Object.values(map)
      .map(row => {
        const openingKg = Number(row.openingKg.toFixed(2))
        const purchasedKg = Number(row.purchasedKg.toFixed(2))
        const consumedKg = Number(row.consumedKg.toFixed(2))
        const writeOffKg = Number(row.writeOffKg.toFixed(2))
        const closingKg = Number(
          (openingKg + purchasedKg - consumedKg - writeOffKg).toFixed(2)
        )
        const avgRate =
          row.purchasedKg > 0
            ? row.purchasedCost / row.purchasedKg
            : row.allTimePurchKg > 0
            ? row.allTimePurchCost / row.allTimePurchKg
            : 0

        return {
          ...row,
          openingKg,
          purchasedKg,
          consumedKg,
          writeOffKg,
          closingKg,
          avgRate,
        }
      })
      .filter(
        r =>
          Math.abs(r.openingKg) > 0.001 ||
          r.purchasedKg > 0 ||
          r.consumedKg > 0 ||
          r.writeOffKg > 0 ||
          Math.abs(r.closingKg) > 0.001
      )
      .sort((a, b) => b.consumedCost - a.consumedCost || b.consumedKg - a.consumedKg)
  }, [speciesLogs, monthStart, monthEnd])

  // Monthly Totals
  const totals = useMemo(() => {
    return itemRows.reduce(
      (acc, r) => {
        acc.openingKg += r.openingKg
        acc.purchasedKg += r.purchasedKg
        acc.purchasedCost += r.purchasedCost
        acc.consumedKg += r.consumedKg
        acc.consumedCost += r.consumedCost
        acc.writeOffKg += r.writeOffKg
        acc.writeOffCost += r.writeOffCost
        acc.closingKg += r.closingKg
        return acc
      },
      {
        openingKg: 0,
        purchasedKg: 0,
        purchasedCost: 0,
        consumedKg: 0,
        consumedCost: 0,
        writeOffKg: 0,
        writeOffCost: 0,
        closingKg: 0,
      }
    )
  }, [itemRows])

  // Allocation breakdown for actual Consumption in selected month
  const allocationStats = useMemo(() => {
    let allocatedCost = 0
    let pendingCost = 0
    speciesLogs.forEach(log => {
      const dateStr = normalizeDateOnly(log.log_date)
      if (!dateStr || dateStr < monthStart || dateStr > monthEnd) return
      if (log.entry_type !== 'Consumption') return
      if (isWriteOffLog(log.notes)) return
      const c = Number(log.total_cost) || 0
      if (log.is_allocated) {
        allocatedCost += c
      } else {
        pendingCost += c
      }
    })
    return { allocatedCost, pendingCost }
  }, [speciesLogs, monthStart, monthEnd])

  // Species-wise breakdown
  const speciesSummaryRows = useMemo(() => {
    const map: Record<
      string,
      {
        species: string
        consumedKg: number
        consumedCost: number
        writeOffKg: number
        writeOffCost: number
        purchasedCost: number
        headCount: number
      }
    > = {}

    speciesLogs.forEach(log => {
      const dateStr = normalizeDateOnly(log.log_date)
      if (!dateStr || dateStr < monthStart || dateStr > monthEnd) return
      const sp = String(log.target_species || 'Goat').trim()
      const spKey = sp.toLowerCase()

      if (!map[spKey]) {
        const heads = allAnimals.filter(a =>
          isAnimalActiveInMonth(a, monthStart, monthEnd, sp)
        ).length

        map[spKey] = {
          species: sp,
          consumedKg: 0,
          consumedCost: 0,
          writeOffKg: 0,
          writeOffCost: 0,
          purchasedCost: 0,
          headCount: heads,
        }
      }

      const qty = Number(log.quantity_kg) || 0
      const cost = Number(log.total_cost) || 0
      const isPurchase = log.entry_type === 'Purchase' || !log.entry_type
      const isWriteOff = !isPurchase && isWriteOffLog(log.notes)

      if (isPurchase) {
        map[spKey].purchasedCost += cost
      } else if (isWriteOff) {
        map[spKey].writeOffKg += qty
        map[spKey].writeOffCost += cost
      } else {
        map[spKey].consumedKg += qty
        map[spKey].consumedCost += cost
      }
    })

    return Object.values(map).sort((a, b) => b.consumedCost - a.consumedCost)
  }, [speciesLogs, allAnimals, monthStart, monthEnd])

  // Daily Consumption & Write-off Logs in Month
  const monthlyOutflowLogs = useMemo(() => {
    return speciesLogs
      .filter(log => {
        const dateStr = normalizeDateOnly(log.log_date)
        if (!dateStr || dateStr < monthStart || dateStr > monthEnd) return false
        return log.entry_type === 'Consumption'
      })
      .sort((a, b) =>
        normalizeDateOnly(b.log_date).localeCompare(normalizeDateOnly(a.log_date))
      )
  }, [speciesLogs, monthStart, monthEnd])

  const dailyAvgKg = effectiveDaysElapsed > 0 ? totals.consumedKg / effectiveDaysElapsed : 0
  const dailyAvgCost = effectiveDaysElapsed > 0 ? totals.consumedCost / effectiveDaysElapsed : 0
  const avgCostPerHead =
    activeHeadCountInMonth > 0 ? Math.round(totals.consumedCost / activeHeadCountInMonth) : 0
  const avgKgPerHead =
    activeHeadCountInMonth > 0 ? totals.consumedKg / activeHeadCountInMonth : 0

  // CSV Export
  const handleDownloadCSV = () => {
    const escapeCell = (val: unknown) => {
      const str = String(val ?? '')
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`
      }
      return str
    }

    const lines: string[] = []
    lines.push([`${farmName} - Monthly Feed Consumption Report`].map(escapeCell).join(','))
    lines.push(
      [
        `Period: ${formatMonthLabel(selectedMonth)}`,
        `Species: ${selectedSpecies}`,
        `Generated: ${formatDateDDMMYYYY(todayStr)}`,
      ]
        .map(escapeCell)
        .join(',')
    )
    lines.push('')

    lines.push('EXECUTIVE SUMMARY')
    lines.push(['Metric', 'Value'].join(','))
    lines.push(['Total Feed Consumed (kg)', totals.consumedKg.toFixed(2)].join(','))
    lines.push(['Total Consumption Cost (PKR)', Math.round(totals.consumedCost)].join(','))
    lines.push(['Write-off / Wastage (kg)', totals.writeOffKg.toFixed(2)].join(','))
    lines.push(['Write-off / Wastage Loss (PKR)', Math.round(totals.writeOffCost)].join(','))
    lines.push(['Total Purchased in Month (kg)', totals.purchasedKg.toFixed(2)].join(','))
    lines.push(['Total Purchased Spend (PKR)', Math.round(totals.purchasedCost)].join(','))
    lines.push(['Active Heads in Period', activeHeadCountInMonth].join(','))
    lines.push(['Avg Consumption Cost / Head (PKR)', avgCostPerHead].join(','))
    lines.push(['Avg Consumption Qty / Head (kg)', avgKgPerHead.toFixed(2)].join(','))
    lines.push(['Daily Avg Consumption (kg/day)', dailyAvgKg.toFixed(2)].join(','))
    lines.push(['Daily Avg Feed Cost (PKR/day)', Math.round(dailyAvgCost)].join(','))
    lines.push(['Allocated Consumption Cost (PKR)', Math.round(allocationStats.allocatedCost)].join(','))
    lines.push(['Pending Split Consumption Cost (PKR)', Math.round(allocationStats.pendingCost)].join(','))
    lines.push('')

    lines.push('ITEM-WISE STOCK & CONSUMPTION BREAKDOWN')
    lines.push(
      [
        'Feed Item',
        'Species',
        'Opening Stock (kg)',
        'Purchased (kg)',
        'Purchased Cost (PKR)',
        'Consumed (kg)',
        'Consumed Cost (PKR)',
        'Write-off (kg)',
        'Write-off Cost (PKR)',
        'Closing Stock (kg)',
        'Avg Rate (PKR/kg)',
        'Cost Share (%)',
      ].join(',')
    )

    itemRows.forEach(r => {
      const sharePct =
        totals.consumedCost > 0
          ? ((r.consumedCost / totals.consumedCost) * 100).toFixed(1)
          : '0.0'
      lines.push(
        [
          r.feedType,
          r.species,
          r.openingKg.toFixed(2),
          r.purchasedKg.toFixed(2),
          Math.round(r.purchasedCost),
          r.consumedKg.toFixed(2),
          Math.round(r.consumedCost),
          r.writeOffKg.toFixed(2),
          Math.round(r.writeOffCost),
          r.closingKg.toFixed(2),
          Math.round(r.avgRate),
          `${sharePct}%`,
        ]
          .map(escapeCell)
          .join(',')
      )
    })

    lines.push(
      [
        'TOTAL',
        selectedSpecies,
        totals.openingKg.toFixed(2),
        totals.purchasedKg.toFixed(2),
        Math.round(totals.purchasedCost),
        totals.consumedKg.toFixed(2),
        Math.round(totals.consumedCost),
        totals.writeOffKg.toFixed(2),
        Math.round(totals.writeOffCost),
        totals.closingKg.toFixed(2),
        '',
        '100%',
      ]
        .map(escapeCell)
        .join(',')
    )
    lines.push('')

    lines.push('MONTHLY CONSUMPTION & WRITE-OFF LOGS')
    lines.push(
      [
        'Date',
        'Feed Item',
        'Species',
        'Category',
        'Quantity (kg)',
        'Cost (PKR)',
        'Split Status',
        'Notes',
      ].join(',')
    )

    monthlyOutflowLogs.forEach(log => {
      const writeOff = isWriteOffLog(log.notes)
      lines.push(
        [
          formatDateDDMMYYYY(log.log_date),
          log.feed_type || '',
          log.target_species || 'Goat',
          writeOff ? 'Write-off / Loss' : 'Animal Consumption',
          Number(log.quantity_kg || 0).toFixed(2),
          Math.round(Number(log.total_cost || 0)),
          writeOff ? 'Excluded (Write-off)' : log.is_allocated ? 'Allocated' : 'Pending Split',
          log.notes || '',
        ]
          .map(escapeCell)
          .join(',')
      )
    })

    const csvContent = lines.join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute(
      'download',
      `monthly-feed-report-${selectedMonth}-${selectedSpecies
        .toLowerCase()
        .replace(/\s+/g, '-')}.csv`
    )
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="min-h-screen bg-slate-50 py-7 px-4 sm:px-6 lg:px-8 print:bg-white print:py-2 print:px-0">
      <div className="max-w-7xl mx-auto space-y-6">
        {(animalsErrorMessage || allAnimals.length === 0) && (
          <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-2xl p-4 text-xs">
            <strong>Livestock Master Notice:</strong>{' '}
            {animalsErrorMessage
              ? `Could not load livestock_master rows (${animalsErrorMessage}). Check Supabase RLS policies.`
              : '0 rows returned from livestock_master for this farm. Verify animals exist in livestock_master and match the active farm.'}
          </div>
        )}

        {/* Top Header & Actions */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:border-slate-300 print:shadow-none">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                {farmName} • ADMIN REPORT
              </span>
              <span className="text-[11px] text-slate-400">
                Generated on {formatDateDDMMYYYY(todayStr)}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              Monthly Feed Consumption Report — {formatMonthLabel(selectedMonth)}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Species: <strong className="text-slate-700">{selectedSpecies}</strong> • Write-offs
              separated from animal feed consumption for accurate FCR &amp; per-head cost
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 print:hidden">
            <button
              type="button"
              onClick={handleDownloadCSV}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl text-xs shadow-xs transition"
            >
              ⬇ Download CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl text-xs shadow-xs transition"
            >
              🖨 Print / Save PDF
            </button>
            <Link
              href="/feed"
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl border border-slate-200 text-xs transition"
            >
              ← Back to Feed Center
            </Link>
          </div>
        </div>

        {/* Filter Bar (Hidden on Print) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4 print:hidden">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full sm:w-auto">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Select Month
              </label>
              <input
                type="month"
                value={selectedMonth}
                onChange={e => {
                  if (e.target.value) {
                    handleFilterChange(e.target.value, selectedSpecies)
                  }
                }}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Target Species
              </label>
              <select
                value={selectedSpecies}
                onChange={e => handleFilterChange(selectedMonth, e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-600"
              >
                {SPECIES_OPTIONS.map(sp => (
                  <option key={sp} value={sp}>
                    {sp === 'All' ? 'All Species' : sp}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>
              Period:{' '}
              <strong className="font-mono text-slate-800">{formatDateDDMMYYYY(monthStart)}</strong>{' '}
              to <strong className="font-mono text-slate-800">{formatDateDDMMYYYY(monthEnd)}</strong>
            </span>
          </div>
        </div>

        {/* Executive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="bg-white p-4 rounded-2xl border border-emerald-200 bg-emerald-50/30 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              Animal Feed Consumed
            </p>
            <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
              {totals.consumedKg.toFixed(1)}{' '}
              <span className="text-xs font-sans font-semibold text-slate-500">kg</span>
            </p>
            <p className="text-xs font-mono font-semibold text-emerald-700 mt-0.5">
              Rs. {Math.round(totals.consumedCost).toLocaleString()}
            </p>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-rose-200 bg-rose-50/30 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-800">
              Write-off / Wastage Loss
            </p>
            <p className="text-2xl font-bold font-mono text-rose-700 mt-1">
              {totals.writeOffKg.toFixed(1)}{' '}
              <span className="text-xs font-sans font-semibold text-rose-400">kg</span>
            </p>
            <p className="text-xs font-mono font-semibold text-rose-600 mt-0.5">
              Rs. {Math.round(totals.writeOffCost).toLocaleString()} (Excluded from FCR)
            </p>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Per-Head Feed Cost
            </p>
            <p className="text-2xl font-bold font-mono text-indigo-700 mt-1">
              Rs. {avgCostPerHead.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {avgKgPerHead.toFixed(1)} kg/head across {activeHeadCountInMonth} active head(s)
            </p>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Daily Burn Rate
            </p>
            <p className="text-2xl font-bold font-mono text-slate-900 mt-1">
              Rs. {Math.round(dailyAvgCost).toLocaleString()}
              <span className="text-xs font-sans font-normal text-slate-400">/day</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {dailyAvgKg.toFixed(1)} kg/day ({effectiveDaysElapsed} days)
            </p>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Split Allocation Status
            </p>
            <p className="text-base font-bold font-mono text-emerald-700 mt-1">
              Split: Rs. {Math.round(allocationStats.allocatedCost).toLocaleString()}
            </p>
            <p className="text-xs font-mono font-semibold text-amber-700 mt-0.5">
              Pending: Rs. {Math.round(allocationStats.pendingCost).toLocaleString()}
            </p>
          </div>
        </div>

        {/* Item-Wise Opening, Purchased, Consumed, Write-off & Closing Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">
                Item-Wise Stock Reconciliation &amp; Monthly Consumption
              </h2>
              <p className="text-[11px] text-slate-400">
                Closing Stock = Opening + Purchased − Animal Consumed − Write-off
              </p>
            </div>
            <span className="text-xs font-mono text-slate-300">
              {itemRows.length} ration item(s)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-bold text-slate-600 uppercase">Feed Item</th>
                  <th className="px-3 py-3 text-right font-bold text-slate-600 uppercase">Opening (kg)</th>
                  <th className="px-3 py-3 text-right font-bold text-blue-700 uppercase">Purchased (kg / Rs.)</th>
                  <th className="px-3 py-3 text-right font-bold text-emerald-700 uppercase">Consumed (kg / Rs.)</th>
                  <th className="px-3 py-3 text-right font-bold text-rose-700 uppercase">Write-off (kg / Rs.)</th>
                  <th className="px-3 py-3 text-right font-bold text-slate-900 uppercase">Closing (kg)</th>
                  <th className="px-3 py-3 text-right font-bold text-slate-600 uppercase">Avg Rate</th>
                  <th className="px-4 py-3 text-right font-bold text-slate-600 uppercase">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {itemRows.length > 0 ? (
                  itemRows.map(row => {
                    const sharePct =
                      totals.consumedCost > 0
                        ? ((row.consumedCost / totals.consumedCost) * 100).toFixed(1)
                        : '0.0'
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/80">
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{row.feedType}</div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.2 text-[10px] font-semibold rounded bg-slate-100 text-slate-600">
                            {row.species}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-700">
                          {row.openingKg.toFixed(1)} kg
                        </td>
                        <td className="px-3 py-3 text-right font-mono">
                          <div className="font-semibold text-blue-700">
                            +{row.purchasedKg.toFixed(1)} kg
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Rs. {Math.round(row.purchasedCost).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono bg-emerald-50/30">
                          <div className="font-bold text-emerald-700">
                            {row.consumedKg.toFixed(1)} kg
                          </div>
                          <div className="text-[11px] font-semibold text-slate-700">
                            Rs. {Math.round(row.consumedCost).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono">
                          {row.writeOffKg > 0 ? (
                            <>
                              <div className="font-semibold text-rose-700">
                                {row.writeOffKg.toFixed(1)} kg
                              </div>
                              <div className="text-[11px] text-rose-500">
                                Rs. {Math.round(row.writeOffCost).toLocaleString()}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-mono font-bold ${
                            row.closingKg <= 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {row.closingKg.toFixed(1)} kg
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-600">
                          {row.avgRate > 0 ? `Rs. ${Math.round(row.avgRate)}/kg` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-700">
                          {sharePct}%
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td colSpan={8} className="px-6 py-10 text-center text-slate-400">
                      No stock or consumption activity recorded for {formatMonthLabel(selectedMonth)}.
                    </td>
                  </tr>
                )}
              </tbody>
              {itemRows.length > 0 && (
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td className="px-4 py-3 uppercase">Monthly Total</td>
                    <td className="px-3 py-3 text-right font-mono">
                      {totals.openingKg.toFixed(1)} kg
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-blue-800">
                      <div>+{totals.purchasedKg.toFixed(1)} kg</div>
                      <div className="text-[11px]">
                        Rs. {Math.round(totals.purchasedCost).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-emerald-800 bg-emerald-100/50">
                      <div>{totals.consumedKg.toFixed(1)} kg</div>
                      <div className="text-[11px]">
                        Rs. {Math.round(totals.consumedCost).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-rose-800">
                      <div>{totals.writeOffKg.toFixed(1)} kg</div>
                      <div className="text-[11px]">
                        Rs. {Math.round(totals.writeOffCost).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono">
                      {totals.closingKg.toFixed(1)} kg
                    </td>
                    <td className="px-3 py-3 text-right font-mono">—</td>
                    <td className="px-4 py-3 text-right font-mono">100%</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Species-Wise Summary */}
        {selectedSpecies === 'All' && speciesSummaryRows.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50">
              <h2 className="text-sm font-bold text-slate-900">Species-Wise Consumption Summary</h2>
              <p className="text-[11px] text-slate-500">
                Per-species feed cost &amp; average cost per head (excluding write-offs)
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-600 uppercase">Species</th>
                    <th className="px-4 py-2.5 text-right font-bold text-slate-600 uppercase">Active Heads</th>
                    <th className="px-4 py-2.5 text-right font-bold text-emerald-700 uppercase">Consumed (kg)</th>
                    <th className="px-4 py-2.5 text-right font-bold text-emerald-700 uppercase">Consumed Cost</th>
                    <th className="px-4 py-2.5 text-right font-bold text-indigo-700 uppercase">Avg Cost / Head</th>
                    <th className="px-4 py-2.5 text-right font-bold text-rose-700 uppercase">Write-off Loss</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {speciesSummaryRows.map(sp => {
                    const perHead =
                      sp.headCount > 0 ? Math.round(sp.consumedCost / sp.headCount) : 0
                    return (
                      <tr key={sp.species} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-bold text-slate-900">{sp.species}</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-700">
                          {sp.headCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                          {sp.consumedKg.toFixed(1)} kg
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                          Rs. {Math.round(sp.consumedCost).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-indigo-700">
                          {sp.headCount > 0 ? `Rs. ${perHead.toLocaleString()}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-rose-600">
                          {sp.writeOffCost > 0
                            ? `Rs. ${Math.round(sp.writeOffCost).toLocaleString()} (${sp.writeOffKg.toFixed(1)} kg)`
                            : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Daily Consumption & Write-off Log Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Daily Consumption &amp; Write-off Entries ({monthlyOutflowLogs.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Chronological record of all stock-out entries in {formatMonthLabel(selectedMonth)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDailyLogs(prev => !prev)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 print:hidden"
            >
              {showDailyLogs ? 'Hide Entries' : 'Show Entries'}
            </button>
          </div>

          {showDailyLogs && (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Date</th>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Feed Item</th>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Species</th>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Type</th>
                    <th className="px-4 py-2.5 text-right font-bold text-slate-500 uppercase">Qty (kg)</th>
                    <th className="px-4 py-2.5 text-right font-bold text-slate-500 uppercase">Cost (Rs.)</th>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Split Status</th>
                    <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyOutflowLogs.length > 0 ? (
                    monthlyOutflowLogs.map(log => {
                      const writeOff = isWriteOffLog(log.notes)
                      return (
                        <tr
                          key={log.id}
                          className={writeOff ? 'bg-rose-50/40' : 'hover:bg-slate-50'}
                        >
                          <td className="px-4 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {formatDateDDMMYYYY(log.log_date)}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-slate-900">
                            {log.feed_type}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            {log.target_species || 'Goat'}
                          </td>
                          <td className="px-4 py-2.5">
                            {writeOff ? (
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                                Write-off / Loss
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                                Consumption
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-800">
                            {Number(log.quantity_kg || 0).toFixed(1)} kg
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900">
                            Rs. {Math.round(Number(log.total_cost || 0)).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 text-[11px] font-semibold">
                            {writeOff ? (
                              <span className="text-rose-600">Excluded</span>
                            ) : log.is_allocated ? (
                              <span className="text-emerald-700">✓ Allocated</span>
                            ) : (
                              <span className="text-amber-700">• Pending Split</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">{log.notes || '—'}</td>
                        </tr>
                      )
                    })
                  ) : (
                    <tr>
                      <td colSpan={8} className="px-6 py-8 text-center text-slate-400">
                        No consumption or write-off entries recorded in {formatMonthLabel(selectedMonth)}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}