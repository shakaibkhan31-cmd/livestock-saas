import { createClient } from '@/utils/supabase/server'

export type UserRole = 'admin' | 'staff'
export type MembershipStatus = 'active' | 'invited' | 'suspended' | 'left'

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

  // 1. Check if user is direct farm owner
  const { data: ownedFarms } = await supabase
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

  // 2. Check farm_users membership
  const { data: memberships } = await supabase
    .from('farm_users')
    .select('farm_id, role, status, farms!inner(id, farm_name)')
    .eq('user_id', user.id)
    .neq('status', 'left')
    .order('joined_at', { ascending: false })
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

  const farmObj = Array.isArray(membership.farms) ? membership.farms[0] : membership.farms
  const role: UserRole = membership.role === 'admin' ? 'admin' : 'staff'

  return {
    user,
    farm: farmObj,
    role,
    status: 'active' as MembershipStatus,
    isSuspended: false,
  }
}