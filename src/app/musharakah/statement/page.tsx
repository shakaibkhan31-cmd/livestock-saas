import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getUserFarmAndRole, isAdminRole, isPartnerRole } from '@/utils/rbac'
import {
  calculateMusharakahPoolMetrics,
  getDaysInYearMonth,
  isVoidText,
  MUSHARAKAH_BUDGET_CATEGORIES,
  MusharakahBudgetCategory,
} from '@/utils/musharakah'
import { formatDateDDMMYYYY } from '@/utils/breakeven'
import PrintStatementButton from '@/components/PrintStatementButton'

export default async function MusharakahMonthlyStatementPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>
}) {
  const sp = await searchParams
  const { user, farm, role, partnerRecord } = await getUserFarmAndRole()

  if (!user) return redirect('/login')
  if (!farm) return redirect('/onboarding')
  if (!isAdminRole(role) && !isPartnerRole(role)) {
    return redirect('/animals')
  }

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

  if (!activePool) return redirect('/musharakah')

  const [
    { data: musharakahAnimals },
    { data: musharakahFinancials },
    { data: budgets },
    { data: partners },
    { data: approvals },
    withdrawalsRes,
  ] = await Promise.all([
    supabase
      .from('livestock_master')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('musharakah_tag', 'Musharakah'),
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
      .from('musharakah_partners')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('musharakah_approvals')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .eq('musharakah_tag', 'Musharakah')
      .order('created_at', { ascending: false }),
    supabase
      .from('musharakah_withdrawals')
      .select('*')
      .eq('farm_id', farm.id)
      .eq('pool_id', activePool.id)
      .order('withdrawal_date', { ascending: false }),
  ])

  const animals = musharakahAnimals || []
  const finLogs = (musharakahFinancials || []).filter((f: any) => !isVoidText(f.notes))
  const withdrawals = withdrawalsRes?.error ? [] : withdrawalsRes?.data || []
  const totalWithdrawals = withdrawals.reduce(
    (s: number, w: any) => s + Math.max(0, Number(w.amount || 0)),
    0
  )

  const partnerSharePct = Number(activePool.partner_profit_share_pct ?? 70)
  const founderSharePct = Number(activePool.founder_profit_share_pct ?? 30)

  const metrics = calculateMusharakahPoolMetrics({
    partners: partners || [],
    animals,
    financialLogs: finLogs,
    otherAssetsValue: Number(activePool.other_assets_value || 0),
    liabilitiesAmount: Number(activePool.liabilities_amount || 0),
    withdrawalsAmount: totalWithdrawals,
    partnerProfitSharePct: partnerSharePct,
    founderProfitSharePct: founderSharePct,
  })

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

  return (
    <div className="min-h-screen bg-white text-slate-900 py-8 px-4 sm:px-8 print:py-2 print:px-4">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Top Controls (Hidden on Print) */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link
            href={`/musharakah?month=${selectedMonth}`}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← Back to Musharakah
          </Link>

          <div className="flex items-center gap-2">
            <form method="GET" action="/musharakah/statement" className="flex items-center gap-2">
              <input
                type="month"
                name="month"
                defaultValue={selectedMonth}
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono"
              />
              <button
                type="submit"
                className="px-3.5 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold"
              >
                Update Month
              </button>
            </form>
            <PrintStatementButton />
          </div>
        </div>

        {/* Statement Header */}
        <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {farm.farm_name} • Musharakah Monthly Statement
            </p>
            <h1 className="text-2xl font-bold text-slate-900 mt-0.5">
              {activePool.pool_name} ({selectedMonth})
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Period: {selectedMonth}-01 to {selectedMonth}-{String(daysInMonth).padStart(2, '0')} • Generated on {formatDateDDMMYYYY(todayStr)}
            </p>
          </div>
          <div className="text-xs font-mono text-right text-slate-600">
            <div>Share Split: {partnerSharePct}% Partner / {founderSharePct}% Founder</div>
            <div>Active Pool Animals: {animals.length}</div>
          </div>
        </div>

        {/* Risk Disclaimer */}
        <div className="p-3 bg-slate-100 border border-slate-300 rounded-xl text-center text-[11px] font-bold">
          NO GUARANTEED CAPITAL • NO MINIMUM RETURN • GENUINE MUSHARAKAH RISK
        </div>

        {/* Partner Personal Summary if Partner */}
        {isPartner && (
          <div className="p-4 rounded-xl border border-amber-300 bg-amber-50/60 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Partner Name</p>
              <p className="font-bold text-slate-900 mt-0.5">
                {currentPartnerRow?.partner_name || partnerRecord?.partner_name || user.email}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Cash Contributed</p>
              <p className="font-mono font-bold text-slate-900 mt-0.5">
                PKR {Number(currentPartnerRow?.cash || 0).toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Mera Hissa (Profit Ratio)</p>
              <p className="font-mono font-bold text-amber-900 mt-0.5">
                {meraHissaProfitPct.toFixed(2)}%
              </p>
            </div>
            <div>
              <p className="text-slate-500">NAV Share</p>
              <p className="font-mono font-bold text-slate-900 mt-0.5">
                {currentPartnerRow?.navShare === null || currentPartnerRow?.navShare === undefined
                  ? 'TBD'
                  : `PKR ${Math.round(currentPartnerRow.navShare).toLocaleString()}`}
              </p>
            </div>
          </div>
        )}

        {/* Pool Snapshot */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200">
            <p className="text-slate-500">Pool Capital</p>
            <p className="text-base font-mono font-bold mt-1">
              PKR {metrics.poolCapital.toLocaleString()}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200">
            <p className="text-slate-500">Pool Cash In Hand</p>
            <p className="text-base font-mono font-bold mt-1">
              PKR {metrics.poolCashInHand.toLocaleString()}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200">
            <p className="text-slate-500">Current NAV (Clause 16)</p>
            <p className="text-base font-mono font-bold mt-1">
              PKR {Math.round(metrics.nav).toLocaleString()}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200">
            <p className="text-slate-500">Unrealized Net Pool PnL</p>
            <p className="text-base font-mono font-bold mt-1">
              PKR {metrics.netPoolPnL.toLocaleString()}
            </p>
          </div>
        </div>

        {/* Budget vs Actuals for Selected Month */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold">
            Monthly Budget vs Actual Expenses ({selectedMonth})
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Budget (PKR)</th>
                <th className="py-2.5 px-4">Actual Spent (PKR)</th>
                <th className="py-2.5 px-4">Variance (PKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {MUSHARAKAH_BUDGET_CATEGORIES.map(cat => {
                const b = budgetMap.get(cat) || 0
                const a = actualByCategory.get(cat) || 0
                const variance = b - a
                return (
                  <tr key={cat}>
                    <td className="py-2.5 px-4 font-sans font-semibold text-slate-800">{cat}</td>
                    <td className="py-2.5 px-4">{b.toLocaleString()}</td>
                    <td className="py-2.5 px-4">{a.toLocaleString()}</td>
                    <td
                      className={`py-2.5 px-4 font-bold ${
                        variance < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {variance >= 0 ? `+${variance.toLocaleString()}` : variance.toLocaleString()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Month Financial Transactions */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold">
            Musharakah Transactions ({selectedMonth}) — {monthLogs.length} entries
          </div>
          {monthLogs.length > 0 ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Notes</th>
                  <th className="py-2.5 px-4 text-right">Amount (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthLogs.map((log: any) => (
                  <tr key={log.id}>
                    <td className="py-2 px-4 font-mono">{formatDateDDMMYYYY(log.transaction_date)}</td>
                    <td className="py-2 px-4 font-semibold">{log.entry_type}</td>
                    <td className="py-2 px-4">{log.category}</td>
                    <td className="py-2 px-4 text-slate-500">{log.notes || '—'}</td>
                    <td className="py-2 px-4 text-right font-mono font-bold">
                      {Number(log.amount || 0).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-4 text-xs text-slate-400">No transactions recorded in {selectedMonth}.</div>
          )}
        </div>

        {/* Approvals Summary */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold">
            Approvals Log ({(approvals || []).length} total)
          </div>
          {(approvals || []).length > 0 ? (
            <div className="divide-y divide-slate-100 text-xs">
              {(approvals || []).map((app: any) => (
                <div key={app.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold uppercase">{app.approval_type}</span>
                    <span className="text-slate-600 ml-2">— {app.reason}</span>
                  </div>
                  <span className="font-mono font-bold uppercase">
                    {app.status} • PKR {Number(app.amount || 0).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 text-xs text-slate-400">No approval records.</div>
          )}
        </div>
      </div>
    </div>
  )
}