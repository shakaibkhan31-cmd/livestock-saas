'use client'

import { useState } from 'react'
import { handleLogin, handleForgotPassword } from './actions'

export default function LoginForm({ message }: { message?: string }) {
  const [showPassword, setShowPassword] = useState(false)
  const [isForgot, setIsForgot] = useState(false)
  const [loading, setLoading] = useState(false)

  const isError = message && !message.includes('bhej diya hai')
  const isSuccess = message && message.includes('bhej diya hai')

  return (
    <div>
      {message && (
        <div
          className={`mb-4 rounded-md px-4 py-3 text-sm ${
            isSuccess
              ? 'bg-green-50 text-green-700 border border-green-200'
              : 'bg-red-50 text-red-700 border border-red-200'
          }`}
        >
          {message}
        </div>
      )}

      {!isForgot ? (
        // ---- LOGIN FORM ----
        <form
          className="flex flex-col gap-4"
          onSubmit={() => setLoading(true)}
          action={handleLogin}
        >
          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium text-gray-700">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              placeholder="aap@email.com"
              required
              className="w-full rounded-md border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-green-500"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <button
                type="button"
                onClick={() => setIsForgot(true)}
                className="text-sm text-green-600 hover:underline"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                placeholder="Password"
                required
                className="w-full rounded-md border px-4 py-2 pr-12 focus:outline-none focus:ring-2 focus:ring-green-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="rounded-md bg-green-600 py-2.5 font-medium text-white transition hover:bg-green-700 disabled:opacity-60"
          >
            {loading ? 'Logging in...' : 'Sign In'}
          </button>
        </form>
      ) : (
        // ---- FORGOT PASSWORD FORM ----
        <form className="flex flex-col gap-4" action={handleForgotPassword}>
          <p className="text-sm text-gray-600">
            Apni email likhein, hum password reset ka link bhej denge.
          </p>
          <div>
            <label htmlFor="forgot-email" className="mb-1 block text-sm font-medium text-gray-700">
              Email address
            </label>
            <input
              id="forgot-email"
              name="email"
              type="email"
              placeholder="aap@email.com"
              required
              className="w-full rounded-md border px-4 py-2 focus:outline-none focus:ring-2 focus:ring-green-500"
            />
          </div>

          <button
            type="submit"
            className="rounded-md bg-green-600 py-2.5 font-medium text-white transition hover:bg-green-700"
          >
            Reset Link Bhejein
          </button>

          <button
            type="button"
            onClick={() => setIsForgot(false)}
            className="text-sm text-gray-500 hover:underline"
          >
            ← Wapis Login pe jayein
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-gray-500">
        Naya Farm banana hai?{' '}
        <a href="/signup" className="text-green-600 hover:underline">
          Sign Up karein
        </a>
        <br />
        <span className="text-xs text-gray-400">Team me join karna hai? Farm owner se invite maangein.</span>
      </p>
    </div>
  )
}