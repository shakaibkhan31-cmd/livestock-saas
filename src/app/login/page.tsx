import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getDefaultLandingRoute, getUserFarmAndRole } from '@/utils/rbac'
import LoginForm from './LoginForm'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // Pehle se login hai to role ke mutabiq landing route par bhejein
  if (user) {
    const { role } = await getUserFarmAndRole()
    redirect(getDefaultLandingRoute(role))
  }

  const params = await searchParams

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-lg">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-3xl">
            🐑
          </div>
          <h1 className="text-2xl font-bold text-gray-900">BAA BAA Shed</h1>
          <p className="mt-1 text-sm text-gray-500">
            Apne farm ka dashboard kholne ke liye login karein
          </p>
        </div>

        <LoginForm message={params.message} />
      </div>
    </div>
  )
}