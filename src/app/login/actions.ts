'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getDefaultLandingRoute, getUserFarmAndRole } from '@/utils/rbac'

function getSiteUrl() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : 'http://localhost:3000')
  )
}

export async function handleLogin(formData: FormData) {
  const email = formData.get('email') as string
  const password = formData.get('password') as string
  const supabase = await createClient()

  const { error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    // User-friendly error
    const msg =
      error.message === 'Invalid login credentials'
        ? 'Email ya password galat hai. Dobara try karein.'
        : error.message
    return redirect(`/login?message=${encodeURIComponent(msg)}`)
  }

  const { role } = await getUserFarmAndRole()
  return redirect(getDefaultLandingRoute(role))
}

export async function handleForgotPassword(formData: FormData) {
  const email = formData.get('email') as string
  const supabase = await createClient()

  // Reset link bhi wahi /set-password pe jayega
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${getSiteUrl()}/set-password`,
  })

  if (error) {
    return redirect(`/login?message=${encodeURIComponent(error.message)}`)
  }

  return redirect(
    `/login?message=${encodeURIComponent(
      'Password reset link email par bhej diya hai. Email check karein.'
    )}`
  )
}