'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'

export default function SetPasswordPage() {
  const router = useRouter()
  const supabase = createClient()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('Invite verify ho raha hai...')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const init = async () => {
      // Case 1: ?code=... (PKCE verify link)
      const code = new URLSearchParams(window.location.search).get('code')
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code)
        if (error) {
          setMsg('Link expire ho gaya hai. Admin se dobara Invite mangwayein.')
          setLoading(false)
          return
        }
      }
      // Case 2: #access_token=... (hash link) — supabase-js khud handle karta hai
      const { data } = await supabase.auth.getSession()
      if (data.session) {
        setReady(true)
        setMsg('')
      } else {
        setMsg('Link expire ho gaya hai. Admin se dobara Invite mangwayein.')
      }
      setLoading(false)
    }
    init()
  }, [])

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password.length < 6) return setMsg('Password kam az kam 6 characters ka ho.')
    if (password !== confirm) return setMsg('Dono password match nahi kar rahe.')
    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setMsg(error.message)
      setLoading(false)
      return
    }
    router.push('/animals')
  }

  if (loading) return <p className="p-6 text-center">{msg}</p>
  if (!ready) return <p className="p-6 text-center text-rose-600">{msg}</p>

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <form onSubmit={onSubmit} className="bg-white rounded-2xl border p-6 w-full max-w-sm space-y-3">
        <h1 className="text-xl font-bold">Set Your Password</h1>
        <p className="text-sm text-slate-500">Apna naya password set karein.</p>
        <input
          type="password"
          placeholder="New Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full border rounded-lg px-3 py-2"
        />
        <input
          type="password"
          placeholder="Confirm Password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full border rounded-lg px-3 py-2"
        />
        {msg && <p className="text-sm text-rose-600">{msg}</p>}
        <button className="w-full bg-slate-900 text-white rounded-lg py-2 font-semibold">
          Set Password & Enter
        </button>
      </form>
    </div>
  )
}