import { createClient } from '@/utils/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'

export type UserRole = 'admin' | 'staff'
export type MembershipStatus = 'active' | 'invited' | 'suspended' | 'left'

function getAdminClient() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

export async function getUserFarmAndRole() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return {
      user: null,
      farm: null,
      role: null as UserRole | null,
      status: null as MembershipStatus | null,
      isSuspended: false,
    }
  }

  const admin = getAdminClient()

  // 1. Check if user is direct farm owner
  const { data: ownedFarms } = await admin
    .from('farms')
    .select('*')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)

  const ownedFarm = ownedFarms?.[0] || null

  if (ownedFarm) {
    return {
      user,
      farm: ownedFarm,
      role: 'admin' as UserRole,
      status: 'active' as MembershipStatus,
      isSuspended: false,
    }
  }

  // 2. Check farm_users membership - FIXED: JOIN hataya, RLS bypass ke liye admin use kiya
  const { data: memberships } = await admin
    .from('farm_users')
    .select('farm_id, role, status')
    .eq('user_id', user.id)
    .neq('status', 'left')
    .limit(1)

  const membership = memberships?.[0] || null

  if (!membership) {
    return {
      user,
      farm: null,
      role: null as UserRole | null,
      status: null as MembershipStatus | null,
      isSuspended: false,
    }
  }

  if (membership.status === 'suspended') {
    return {
      user,
      farm: null,
      role: null as UserRole | null,
      status: 'suspended' as MembershipStatus,
      isSuspended: true,
      suspendedFarmId: membership.farm_id,
    }
  }

  if (membership.status === 'invited') {
    return {
      user,
      farm: null,
      role: null as UserRole | null,
      status: 'invited' as MembershipStatus,
      isSuspended: false,
    }
  }

  // 3. Farm alag se lao - JOIN ki jagah
  const { data: farmObj } = await admin
    .from('farms')
    .select('id, farm_name')
    .eq('id', membership.farm_id)
    .single()

  const role: UserRole = membership.role === 'admin' ? 'admin' : 'staff'

  return {
    user,
    farm: farmObj,
    role,
    status: 'active' as MembershipStatus,
    isSuspended: false,
  }
}