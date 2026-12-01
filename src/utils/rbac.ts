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
  } = await supabase.auth.getUser()

  if (!user) {
  return { user: null, farm: null, role: null, isSuspended: false, partnerRecord: null }
}

  // Check active membership in farm_users first
  const { data: memberships } = await supabase
  .from('farm_users')
  .select('id, farm_id, role, status')
  .eq('user_id', user.id)

  const activeMembership = (memberships || []).find((m: any) => m.status === 'active') || null
  const suspendedMembership = (memberships || []).find((m: any) => m.status === 'suspended') || null

  // Check if user is an active Musharakah Capital Partner
  const partnerQuery = supabase
    .from('musharakah_partners')
    .select('id, farm_id, pool_id, partner_name, cash_contributed, status, email, user_id')
    .eq('status', 'active')

  const { data: partnerRows } = user.email
    ? await partnerQuery.or(`user_id.eq.${user.id},email.ilike.${user.email}`)
    : await partnerQuery.eq('user_id', user.id)

  const activePartner = (partnerRows || []).find((p: any) => p.status === 'active') || null

  // Resolve farm
  let farm: FarmRecord | null = null
  const targetFarmId = activeMembership?.farm_id || suspendedMembership?.farm_id || activePartner?.farm_id || null

  if (targetFarmId) {
    const { data: f } = await supabase
      .from('farms')
      .select('*')
      .eq('id', targetFarmId)
      .maybeSingle()
    farm = (f as FarmRecord) || null
  } else {
    const { data: ownedFarm } = await supabase
      .from('farms')
      .select('*')
      .eq('owner_id', user.id)
      .maybeSingle()
    farm = (ownedFarm as FarmRecord) || null
  }

  if (!farm) {
  return {
    user: { id: user.id, email: user.email },
    farm: null,
    role: activeMembership?.role || null,
    isSuspended: Boolean(suspendedMembership),
    partnerRecord: null,
  }
}

  const isOwner = farm.owner_id === user.id
  const memberRoleLower = String(activeMembership?.role || '').trim().toLowerCase()

  // Partner role applies when user is active in musharakah_partners and has partner role in farm_users (and is not farm owner/admin)
  if (!isOwner && memberRoleLower !== 'admin' && activePartner && memberRoleLower === 'partner') {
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