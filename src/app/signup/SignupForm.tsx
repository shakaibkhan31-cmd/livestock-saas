'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { handleSignup } from './actions'

export default function SignupForm() {
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const message = useSearchParams().get('message')

  return (
    <div>
      {message && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {message}
        </div>
      )}

      <form className="flex flex-col gap-4" action={handleSignup} onSubmit={() => setLoading(true)}>
        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Aapka Naam</label>
          <input name="fullName" required placeholder="Shakaib Akhtar Khan" className="w-full rounded-md border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-green-500" />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Farm ka Naam</label>
          <input name="farmName" required placeholder="BAA BAA Shed Farm" className="w-full rounded-md border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-green-500" />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Email address</label>
          <input name="email" type="email" required placeholder="aap@email.com" className="w-full rounded-md border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-green-500" />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Password</label>
          <div className="relative">
            <input name="password" type={showPassword ? 'text' : 'password'} required minLength={6} placeholder="Kam az kam 6 characters" className="w-full rounded-md border px-4 py-2 pr-12 focus:outline-none focus:ring-2 focus:ring-green-500" />
            <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        <button type="submit" disabled={loading} className="rounded-md bg-green-600 py-2.5 font-medium text-white transition hover:bg-green-700 disabled:opacity-60">
          {loading ? 'Farm ban raha hai...' : 'Sign Up & Farm Banayein'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-gray-500">
        Pehle se account hai? <a href="/login" className="text-green-600 hover:underline">Login karein</a>
      </p>
    </div>
  )
}