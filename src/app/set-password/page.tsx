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
  // Recovery ko yahin pehchan lo, Effect me setState nahi karna padega
  const [isRecovery] = useState(() => {
    if (typeof window === 'undefined') return false
    return (
      window.location.search.includes('type=recovery') ||
      window.location.hash.includes('type=recovery')
    )
  })
  const [msg, setMsg] = useState(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('type=recovery')) {
      return 'Password reset link verify ho raha hai...'
    }
    return 'Invite verify ho raha hai...'
  })
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const search = window.location.search
    const hash = window.location.hash
    const recovery =
      search.includes('type=recovery') || hash.includes('type=recovery')

    // Listener ka sahi Type — any nahi
    let listener: { subscription: { unsubscribe: () => void } } | null = null
    let cancelled = false

    const init = async () => {
      // --- FIX: Hash se Token Haath se Pakro ---
      const hashParams = new URLSearchParams(hash.replace('#', ''))
      const access_token = hashParams.get('access_token')
      const refresh_token = hashParams.get('refresh_token')

      if (access_token && refresh_token) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token,
          refresh_token,
        })
        if (!sessionError) {
          if (cancelled) return
          setReady(true)
          setMsg('')
          setLoading(false)
          window.history.replaceState(null, '', '/set-password')
          return
        }
      }
      // --- FIX KHATAM ---

      // Case 1: ?code=...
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

      // Case 2: getSession check
      const { data } = await supabase.auth.getSession()
      if (cancelled) return
      if (data.session) {
        setReady(true)
        setMsg('')
        setLoading(false)
        return
      }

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

    // --- NAYA FIX: Partner Row ko user_id se Link karo ---
    // musharakah_partners me user_id NULL hota hai, sirf email hoti hai.
    // Pehle usko Link karenge, phir Redirect karenge.
    const { data: { user } } = await supabase.auth.getUser()
    if (user && user.email) {
      // 1. Jahan Email match kare aur user_id NULL ho, wahan user_id daal do
      await supabase
        .from('musharakah_partners')
        .update({ user_id: user.id })
        .eq('email', user.email)
        .is('user_id', null)

      // 2. Ab Check karo — user_id se YA Email se
      const { data: partner } = await supabase
        .from('musharakah_partners')
        .select('id')
        .or(`user_id.eq.${user.id},email.eq.${user.email}`)
        .maybeSingle()

      if (partner) {
        router.push('/musharakah')
        return
      }
    }
    // --- FIX KHATAM ---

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