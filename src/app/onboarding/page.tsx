import { createClient } from '@/utils/supabase/server'
import { getDefaultLandingRoute, getUserFarmAndRole } from '@/utils/rbac'
import { redirect } from 'next/navigation'

export default async function OnboardingPage() {
  const { user, farm, role } = await getUserFarmAndRole()
  if (!user) return redirect('/login')
  if (farm) return redirect(getDefaultLandingRoute(role))

  const createFarm = async (formData: FormData) => {
    'use server'
    const farmName = formData.get('farmName') as string
    const supabase = await createClient()

    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser()
    if (!currentUser) return redirect('/login')

    const { error } = await supabase
      .from('farms')
      .insert([{ farm_name: farmName, owner_id: currentUser.id }])

    if (error) {
      console.error('Error creating farm:', error.message)
      return redirect(`/onboarding?message=${encodeURIComponent(error.message)}`)
    }

    return redirect('/')
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50">
      <div className="p-8 bg-white rounded-lg shadow-md w-[400px]">
        <h1 className="mb-2 text-2xl font-bold text-gray-800">Setup Your Farm</h1>
        <p className="mb-6 text-sm text-gray-500">Enter your farm or shed name to get started.</p>
        <form action={createFarm} className="flex flex-col gap-4">
          <input
            name="farmName"
            type="text"
            placeholder="e.g. BAA BAA Urban Rooftop Shed"
            required
            className="px-4 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500"
          />
          <button
            type="submit"
            className="py-2 text-white bg-green-600 rounded-md hover:bg-green-700 transition font-medium"
          >
            Create Farm &amp; Continue
          </button>
        </form>
      </div>
    </div>
  )
}