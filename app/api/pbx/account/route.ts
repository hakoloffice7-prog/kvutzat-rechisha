import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readAccountUsage } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'

// חיוב ושימוש בטכנוליין — מנהל בלבד
export async function GET() {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  try {
    const u = await readAccountUsage()
    const s = u.systems?.[0]
    return NextResponse.json({ ok: true, plan: s?.plan, monthly: u.total_monthly, overage: s?.overage ?? 0, wallet: s?.wallet ?? 0, chargedThisMonth: u.charged_this_month })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'שגיאה' }, { status: 502 })
  }
}
