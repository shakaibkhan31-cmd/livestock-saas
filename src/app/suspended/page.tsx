import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getUserFarmAndRole } from '@/utils/rbac'

export default async function SuspendedPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const params = await searchParams
  const { user, farm, isSuspended } = await getUserFarmAndRole()

  if (!user) return redirect('/login')
  if (!isSuspended && farm) return redirect('/dashboard')
  if (!isSuspended && !farm) return redirect('/onboarding')

  const signOutAction = async () => {
    'use server'
    const supabase = await createClient()
    await supabase.auth.signOut()
    return redirect('/login')
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl shadow-sm p-6 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center text-xl font-bold">
          !
        </div>
        <h1 className="text-xl font-bold text-slate-900">Account Suspended</h1>
        <p className="text-sm text-slate-600">
          {params.error || 'Aap Suspended hain. Admin se rabta karein.'}
        </p>
        <p className="text-xs text-slate-400">Signed in as: {user.email}</p>
        <form action={signOutAction}>
          <button
            type="submit"
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-sm font-semibold transition cursor-pointer"
          >
            Logout
          </button>
        </form>
      </div>
    </div>
  )
}