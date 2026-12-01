import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getDefaultLandingRoute, getUserFarmAndRole, isAdminRole, isPartnerRole } from '@/utils/rbac'

export default async function Navbar() {
  const { user, role } = await getUserFarmAndRole()
  const isAdmin = isAdminRole(role)
  const isPartner = isPartnerRole(role)
  const brandHref = user ? getDefaultLandingRoute(role) : '/'

  const handleSignOut = async () => {
    'use server'
    const supabaseClient = await createClient()
    await supabaseClient.auth.signOut()
    return redirect('/login')
  }

  const linkClass =
    'block px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition'

  return (
    <nav className="bg-white border-b border-gray-200 shadow-sm relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16">
          <div className="flex items-center space-x-8">
            <Link href={brandHref} className="text-xl font-bold text-green-700">
              🐑 BAA BAA Shed
            </Link>

            {user && isPartner && (
              <div className="hidden md:flex space-x-4">
                <Link
                  href="/musharakah"
                  className="px-3 py-2 rounded-md text-sm font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition"
                >
                  Musharakah Dashboard
                </Link>
              </div>
            )}

            {user && !isPartner && (
              <div className="hidden md:flex space-x-4">
                <Link
                  href="/animals"
                  className="px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition"
                >
                  Livestock Master
                </Link>
                <Link
                  href="/feed"
                  className="px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition"
                >
                  Feed Logs
                </Link>
                {!isAdmin && (
                  <Link
                    href="/tasks"
                    className="px-3 py-2 rounded-md text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition"
                  >
                    My Tasks
                  </Link>
                )}
                {isAdmin && (
                  <>
                    <Link
                      href="/finances"
                      className="px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition"
                    >
                      Finances &amp; Billing
                    </Link>
                    <Link
                      href="/musharakah"
                      className="px-3 py-2 rounded-md text-sm font-medium text-amber-900 hover:text-amber-700 hover:bg-amber-50 transition"
                    >
                      Musharakah
                    </Link>
                    <Link
                      href="/contacts"
                      className="px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition"
                    >
                      Contacts
                    </Link>
                    <Link
                      href="/team"
                      className="px-3 py-2 rounded-md text-sm font-medium text-gray-700 hover:text-green-600 hover:bg-gray-50 transition"
                    >
                      Team
                    </Link>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {user && role && (
              <span
                className={`px-2.5 py-1 text-[11px] font-bold uppercase rounded-full border ${
                  isAdmin
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : isPartner
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {role}
              </span>
            )}
            {user ? (
              <form action={handleSignOut}>
                <button
                  type="submit"
                  className="px-3 sm:px-4 py-2 border border-red-200 text-red-600 text-sm font-medium rounded-md hover:bg-red-50 transition"
                >
                  Sign Out
                </button>
              </form>
            ) : (
              <Link
                href="/login"
                className="px-4 py-2 bg-green-600 text-white text-sm font-medium rounded-md hover:bg-green-700 transition"
              >
                Sign In
              </Link>
            )}

            {/* MOBILE MENU BUTTON */}
            {user && (
              <details className="md:hidden relative">
                <summary className="list-none cursor-pointer px-3 py-2 border border-gray-200 rounded-md text-lg leading-none select-none">
                  ☰
                </summary>
                <div className="absolute right-0 top-full mt-2 w-56 bg-white border border-gray-200 rounded-xl shadow-lg p-2 z-50">
                  {isPartner ? (
                    <Link
                      href="/musharakah"
                      className="block px-3 py-2 rounded-md text-sm font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 transition"
                    >
                      Musharakah Dashboard
                    </Link>
                  ) : (
                    <>
                      <Link href="/animals" className={linkClass}>
                        Livestock Master
                      </Link>
                      <Link href="/feed" className={linkClass}>
                        Feed Logs
                      </Link>
                      {!isAdmin && (
                        <Link
                          href="/tasks"
                          className="block px-3 py-2 rounded-md text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition"
                        >
                          My Tasks
                        </Link>
                      )}
                      {isAdmin && (
                        <>
                          <Link href="/finances" className={linkClass}>
                            Finances &amp; Billing
                          </Link>
                          <Link
                            href="/musharakah"
                            className="block px-3 py-2 rounded-md text-sm font-medium text-amber-900 hover:bg-amber-50 transition"
                          >
                            Musharakah
                          </Link>
                          <Link href="/contacts" className={linkClass}>
                            Contacts
                          </Link>
                          <Link href="/team" className={linkClass}>
                            Team
                          </Link>
                        </>
                      )}
                    </>
                  )}
                </div>
              </details>
            )}
          </div>
        </div>
      </div>
    </nav>
  )
}