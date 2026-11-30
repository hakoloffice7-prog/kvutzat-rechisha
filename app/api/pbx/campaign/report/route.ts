import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readCampaignReport, normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'

// מצב השיחה לכל נמען (ענה / לא ענה / תפוס) מהדוח של טכנוליין — לכל משתמש מחובר
export async function GET(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const id = new URL(request.url).searchParams.get('id') || ''
  const { data: camp } = await supabase.from('voice_campaigns').select('pbx_campaign_id').eq('id', id).maybeSingle()
  if (!camp?.pbx_campaign_id) return NextResponse.json({ ok: true, calls: [] })
  try {
    const r = await readCampaignReport(camp.pbx_campaign_id)
    const calls = (r?.calls || []).map((c: any) => ({ phone: normalizePhone(c.phone || '') || c.phone, status: c.status, retries: c.retries, duration: c.duration, lastCall: c.lastCall }))
    return NextResponse.json({ ok: true, ended: r?.campaign?.status === 'הסתיים', calls })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'שגיאה' }, { status: 502 })
  }
}
