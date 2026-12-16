'use client'

import { useEffect, useState } from 'react'

type AnimalPhotoLightboxProps = {
  photoUrl?: string | null
  tagId: string
  fallbackEmoji: string
  sizeClass?: string
  emojiClass?: string
}

export default function AnimalPhotoLightbox({
  photoUrl,
  tagId,
  fallbackEmoji,
  sizeClass = 'h-11 w-11 rounded-xl',
  emojiClass = 'text-xl',
}: AnimalPhotoLightboxProps) {
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen])

  if (!photoUrl) {
    return (
      <div
        className={`${sizeClass} bg-white border border-slate-200 overflow-hidden flex items-center justify-center shrink-0 shadow-xs`}
      >
        <span className={emojiClass}>{fallbackEmoji}</span>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={e => {
          e.preventDefault()
          e.stopPropagation()
          setIsOpen(true)
        }}
        title={`View ${tagId} photo`}
        className={`group relative ${sizeClass} bg-white border border-slate-200 overflow-hidden flex items-center justify-center shrink-0 shadow-xs cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-emerald-500`}
      >
        <img
          src={photoUrl}
          alt={tagId}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-110"
        />
        <span className="absolute inset-0 bg-slate-950/0 group-hover:bg-slate-950/20 transition-colors" />
      </button>

      {isOpen && (
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono text-xs font-bold">
                  {tagId}
                </span>
                <span className="text-xs text-slate-400">Animal Photo Preview</span>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={photoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
                >
                  Open Original ↗
                </a>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition"
                >
                  Close ✕
                </button>
              </div>
            </div>

            <div className="bg-black flex items-center justify-center max-h-[80vh] overflow-auto p-2">
              <img
                src={photoUrl}
                alt={tagId}
                className="max-h-[76vh] w-auto max-w-full object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </>
  )
}