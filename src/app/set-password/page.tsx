'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'

export default function SetPasswordPage() {
  const router = useRouter()
  const supabase = createClient()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [isRecovery, setIsRecovery] = useState(false)
  const [msg, setMsg] = useState('Invite verify ho raha hai...')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // Invite hai ya Password Reset? URL se pehchano
    const search = window.location.search
    const hash = window.location.hash
    const recovery =
      search.includes('type=recovery') || hash.includes('type=recovery')
    setIsRecovery(recovery)
    if (recovery) setMsg('Password reset link verify ho raha hai...')

    // Listener ko bahar rakhenge taake cleanup me band kar sakein
    let listener: any = null
    let cancelled = false

    const init = async () => {
      // Case 1: ?code=... (PKCE verify link)
      const code = new URLSearchParams(search).get('code')
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code)
        if (error) {
          setMsg(
            recovery
              ? 'Link expire ho gaya hai. Login page se dobara Reset Link mangwayein.'
              : 'Link expire ho gaya hai. Admin se dobara Invite mangwayein.'
          )
          setLoading(false)
          return
        }
      }

      // Case 2: #access_token=... (hash link) — supabase-js khud handle karta hai
      const { data } = await supabase.auth.getSession()
      if (cancelled) return
      if (data.session) {
        setReady(true)
        setMsg('')
        setLoading(false)
        return
      }

      // Session abhi nahi aaya — Auth Change ka wait karo
      const { data: l } = supabase.auth.onAuthStateChange(
        (_event, session) => {
          if (session) {
            setReady(true)
            setMsg('')
            setLoading(false)
          }
        }
      )
      listener = l

      // 3 sec baad bhi session na aaye to expired samjho
      setTimeout(async () => {
        if (cancelled) return
        const { data: retry } = await supabase.auth.getSession()
        if (!retry.session) {
          setMsg(
            recovery
              ? 'Link expire ho gaya hai. Login page se dobara Reset Link mangwayein.'
              : 'Link expire ho gaya hai. Admin se dobara Invite mangwayein.'
          )
        }
        setLoading(false)
      }, 3000)
    }

    init()

    // Sahi Cleanup — Yehi useEffect ka return hai
    return () => {
      cancelled = true
      if (listener) listener.subscription.unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password.length < 6) return setMsg('Password kam az kam 6 characters ka ho.')
    if (password !== confirm) return setMsg('Dono password match nahi kar rahe.')
    setSubmitting(true)
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setMsg(error.message)
      setSubmitting(false)
      return
    }
    router.push('/animals')
  }

  if (loading) return <p className="p-6 text-center">{msg}</p>
  if (!ready) return <p className="p-6 text-center text-rose-600">{msg}</p>

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gray-50">
      <form onSubmit={onSubmit} className="bg-white rounded-2xl border shadow-lg p-6 w-full max-w-sm space-y-3">
        <h1 className="text-xl font-bold">
          {isRecovery ? 'Reset Your Password' : 'Set Your Password'}
        </h1>
        <p className="text-sm text-slate-500">
          {isRecovery
            ? 'Apna naya password set karein.'
            : 'Apna naya password set karein taake aap farm me enter ho sakein.'}
        </p>

        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            placeholder="New Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full border rounded-lg px-3 py-2 pr-12"
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500"
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>

        <input
          type={showPassword ? 'text' : 'password'}
          placeholder="Confirm Password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full border rounded-lg px-3 py-2"
        />

        {msg && <p className="text-sm text-rose-600">{msg}</p>}
        <button
          disabled={submitting}
          className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white rounded-lg py-2 font-semibold"
        >
          {submitting
            ? 'Saving...'
            : isRecovery
              ? 'Reset Password & Enter'
              : 'Set Password & Enter'}
        </button>
      </form>
    </div>
  )
}