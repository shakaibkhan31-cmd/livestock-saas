'use client'

import { useState } from 'react'
import { toJpeg } from 'html-to-image'

export default function DownloadJpegButton({
  fileName = 'receipt.jpg',
}: {
  fileName?: string
}) {
  const [downloading, setDownloading] = useState(false)

  const handleDownload = async () => {
    const el = document.querySelector('.receipt') as HTMLElement | null
    if (!el || downloading) return

    try {
      setDownloading(true)
      const dataUrl = await toJpeg(el, {
        quality: 0.95,
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        cacheBust: true,
      })

      const link = document.createElement('a')
      link.download = fileName
      link.href = dataUrl
      link.click()
    } catch (err) {
      console.error('JPEG export failed:', err)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={downloading}
      style={{
        padding: '8px 14px',
        borderRadius: 8,
        border: '1px solid #cbd5e1',
        background: '#ffffff',
        color: '#0f172a',
        fontSize: 13,
        fontWeight: 600,
        cursor: downloading ? 'wait' : 'pointer',
        opacity: downloading ? 0.7 : 1,
      }}
    >
      {downloading ? 'Saving JPEG...' : '🖼️ Download JPEG'}
    </button>
  )
}