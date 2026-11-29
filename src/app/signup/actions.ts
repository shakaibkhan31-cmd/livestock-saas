'use server'

import { createClient } from '@/utils/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { redirect } from 'next/navigation'

export async function handleSignup(formData: FormData) {
  const fullName = (formData.get('fullName') as string)?.trim()
  const farmName = (formData.get('farmName') as string)?.trim()
  const email = (formData.get('email') as string)?.trim()
  const password = formData.get('password') as string

  if (!fullName || !farmName || !email || !password) {
    return redirect('/signup?message=' + encodeURIComponent('Saare fields bharna zaroori hai.'))
  }

  const supabase = await createClient()

  // 1. User banao — Confirm email ON hai, to session nahi banega, ye normal hai
  const { data: authData, error: authError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName, farm_name: farmName },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/auth/callback`,
    },
  })

  if (authError) {
    return redirect('/signup?message=' + encodeURIComponent(authError.message))
  }

  const user = authData.user
  if (!user) {
    return redirect('/signup?message=' + encodeURIComponent('Signup me masla aaya. Dobara try karein.'))
  }

  // 2. Farm Service Role se banao — is ko session ki zaroorat nahi
  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { data: farm, error: farmError } = await admin
    .from('farms')
    .insert({ farm_name: farmName, owner_id: user.id })
    .select()
    .single()

  if (farmError) {
    return redirect('/signup?message=' + encodeURIComponent('Farm banane me error: ' + farmError.message))
  }

  // 3. Khud ko ADMIN banao
  const { error: memberError } = await admin.from('farm_users').insert({
    farm_id: farm.id,
    user_id: user.id,
    role: 'admin',
  })

  if (memberError) {
    return redirect('/signup?message=' + encodeURIComponent('Admin banane me error: ' + memberError.message))
  }

  // 4. Email verify karne ko bhejo
  return redirect('/login?message=' + encodeURIComponent('Signup ho gaya! Email check karein aur verify karke login karein. Aapka farm pehle se bana hua hai.'))
}