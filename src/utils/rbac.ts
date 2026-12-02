import { createClient } from '@/utils/supabase/server'

export type AppRole = 'admin' | 'partner' | 'staff' | string

export interface FarmRecord {
  id: string
  farm_name: string
  owner_id?: string | null
  [key: string]: any
}

export interface UserFarmRoleResult {
  user: { id: string; email?: string | null } | null
  farm: FarmRecord | null
  role: AppRole | null
  isSuspended: boolean
  partnerRecord: {
    id: string
    pool_id: string
    partner_name: string
    cash_contributed: number
    status: string
  } | null
}

export function getDefaultLandingRoute(role?: string | null): string {
  const normalized = String(role || '').trim().toLowerCase()
  if (normalized === 'partner') return '/musharakah'
  if (normalized === 'staff' || normalized === 'farm_worker') return '/animals'
  return '/animals'
}

export function isPartnerRole(role?: string | null): boolean {
  return String(role || '').trim().toLowerCase() === 'partner'
}

export function isStaffRole(role?: string | null): boolean {
  const norm = String(role || '').trim().toLowerCase()
  return norm === 'staff' || norm === 'farm_worker'
}

export function isAdminRole(role?: string | null): boolean {
  return String(role || '').trim().toLowerCase() === 'admin'
}

export async function getUserFarmAndRole(): Promise<UserFarmRoleResult> {
  const supabase = await createClient()
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser()

  if (authErr) {
    console.error('[getUserFarmAndRole] auth.getUser error:', authErr.message)
  }

  if (!user) {
    return { user: null, farm: null, role: null, isSuspended: false, partnerRecord: null }
  }

  // Check membership in farm_users by user_id
  const { data: membershipsById, error: memByIdErr } = await supabase
    .from('farm_users')
    .select('id, farm_id, role, status, user_id')
    .eq('user_id', user.id)

  if (memByIdErr) {
    console.error('[getUserFarmAndRole] farm_users by user_id error:', memByIdErr.message)
  }

  let memberships = membershipsById || []

  // Fallback check by email if user_id row wasn't linked yet
  if (memberships.length === 0 && user.email) {
    const { data: membershipsByEmail, error: memByEmailErr } = await supabase
      .from('farm_users')
      .select('id, farm_id, role, status, user_id')
      .ilike('email', user.email)

    if (memByEmailErr) {
      if (!memByEmailErr.message.toLowerCase().includes('column')) {
        console.error('[getUserFarmAndRole] farm_users by email error:', memByEmailErr.message)
      }
    } else if (membershipsByEmail && membershipsByEmail.length > 0) {
      memberships = membershipsByEmail
    }
  }

  const activeMembership =
    memberships.find((m: any) => String(m.status || '').trim().toLowerCase() === 'active') || null
  const suspendedMembership =
    memberships.find((m: any) => String(m.status || '').trim().toLowerCase() === 'suspended') || null

  // Check if user is an active Musharakah Capital Partner
  const partnerQuery = supabase
    .from('musharakah_partners')
    .select('id, farm_id, pool_id, partner_name, cash_contributed, status, email, user_id')

  const { data: partnerRows, error: partnerErr } = user.email
    ? await partnerQuery.or(`user_id.eq.${user.id},email.ilike.${user.email}`)
    : await partnerQuery.eq('user_id', user.id)

  if (partnerErr) {
    console.error('[getUserFarmAndRole] musharakah_partners error:', partnerErr.message)
  }

  const activePartner =
    (partnerRows || []).find((p: any) => String(p.status || '').trim().toLowerCase() === 'active') || null

  // Resolve farm
  let farm: FarmRecord | null = null
  const targetFarmId =
    activeMembership?.farm_id || suspendedMembership?.farm_id || activePartner?.farm_id || null

  if (targetFarmId) {
    const { data: f, error: farmByIdErr } = await supabase
      .from('farms')
      .select('*')
      .eq('id', targetFarmId)
      .maybeSingle()

    if (farmByIdErr) {
      console.error('[getUserFarmAndRole] farms by id error:', farmByIdErr.message)
    }
    farm = (f as FarmRecord) || null
  } else {
    const { data: ownedFarm, error: ownedFarmErr } = await supabase
      .from('farms')
      .select('*')
      .eq('owner_id', user.id)
      .maybeSingle()

    if (ownedFarmErr) {
      console.error('[getUserFarmAndRole] farms by owner_id error:', ownedFarmErr.message)
    }
    farm = (ownedFarm as FarmRecord) || null
  }

  // --- FIX: Farm NULL bhi ho to Partner ko mat bhoolo ---
  if (!farm) {
    console.warn('[getUserFarmAndRole] farm resolved as null', {
      userId: user.id,
      email: user.email,
      targetFarmId,
      membershipCount: memberships.length,
    })
    // Agar Active Partner hai, to usko Partner hi return karo
    // Farm ke liye Dummy Farm bana do taake !farm wali Check Onboarding na bheje
    if (activePartner) {
      return {
        user: { id: user.id, email: user.email },
        farm: { id: activePartner.farm_id, farm_name: '' } as FarmRecord,
        role: 'partner',
        isSuspended: Boolean(suspendedMembership),
        partnerRecord: activePartner,
      }
    }
    return {
      user: { id: user.id, email: user.email },
      farm: null,
      role: activeMembership?.role || null,
      isSuspended: Boolean(suspendedMembership),
      partnerRecord: null,
    }
  }
  // --- FIX KHATAM ---

  const isOwner = farm.owner_id === user.id
  const memberRoleLower = String(activeMembership?.role || '').trim().toLowerCase()

  if (!isOwner && memberRoleLower !== 'admin' && activePartner) {
    return {
      user: { id: user.id, email: user.email },
      farm,
      role: 'partner',
      isSuspended: Boolean(suspendedMembership),
      partnerRecord: activePartner,
    }
  }

  if (isOwner || memberRoleLower === 'admin') {
    return {
      user: { id: user.id, email: user.email },
      farm,
      role: 'admin',
      isSuspended: Boolean(suspendedMembership),
      partnerRecord: null,
    }
  }

  if (memberRoleLower === 'staff' || memberRoleLower === 'farm_worker') {
    return {
      user: { id: user.id, email: user.email },
      farm,
      role: 'staff',
      isSuspended: Boolean(suspendedMembership),
      partnerRecord: null,
    }
  }

  return {
    user: { id: user.id, email: user.email },
    farm,
    role: activeMembership?.role || null,
    isSuspended: Boolean(suspendedMembership),
    partnerRecord: null,
  }
}