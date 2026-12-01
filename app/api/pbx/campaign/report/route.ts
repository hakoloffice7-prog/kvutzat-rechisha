import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readCampaignReport, normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const toCall = (c: any) => ({ phone: normalizePhone(c.phone || '') || c.phone, status: c.status, retries: c.retries, duration: c.duration, lastCall: c.lastCall })

// מצב השיחה לכל נמען (ענה / לא ענה / תפוס) מהדוח של טכנוליין — לכל משתמש מחובר.
// הודעה אישית ("multi") — דוח נפרד לכל נמען, מאוחד כאן.
export async function GET(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const id = new URL(request.url).searchParams.get('id') || ''
  const { data: camp } = await supabase.from('voice_campaigns').select('pbx_campaign_id').eq('id', id).maybeSingle()
  if (!camp?.pbx_campaign_id) return NextResponse.json({ ok: true, calls: [] })
  try {
    if (camp.pbx_campaign_id !== 'multi') {
      const r = await readCampaignReport(camp.pbx_campaign_id)
      return NextResponse.json({ ok: true, calls: (r?.calls || []).map(toCall) })
    }
    const { data: recs } = await supabase.from('voice_campaign_recipients').select('pbx_campaign_id').eq('campaign_id', id).not('pbx_campaign_id', 'is', null)
    const ids = (recs || []).map((r) => r.pbx_campaign_id as string)
    const calls: any[] = []
    for (let i = 0; i < ids.length; i += 8) {
      const reports = await Promise.all(ids.slice(i, i + 8).map((pid) => readCampaignReport(pid).catch(() => null)))
      for (const r of reports) for (const c of r?.calls || []) calls.push(toCall(c))
    }
    return NextResponse.json({ ok: true, calls })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'שגיאה' }, { status: 502 })
  }
}
