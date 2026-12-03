'use client'

export default function PrintStatementButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition"
    >
      🖨️ Print / Save PDF
    </button>
  )
}