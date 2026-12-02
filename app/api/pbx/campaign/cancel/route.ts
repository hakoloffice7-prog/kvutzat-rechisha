import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { stopCampaign } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// ביטול הודעה קולית מתוזמנת שעוד לא יצאה
export async function POST(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const id = String(body?.id || '')
  const admin = createAdminClient()
  const { data: camp } = await admin.from('voice_campaigns').select('id, status, scheduled_for, pbx_campaign_id').eq('id', id).maybeSingle()
  if (!camp) return NextResponse.json({ error: 'ההודעה לא נמצאה' }, { status: 404 })
  if (camp.status !== 'scheduled' || !camp.scheduled_for || new Date(camp.scheduled_for) <= new Date()) {
    return NextResponse.json({ error: 'אפשר לבטל רק הודעה מתוזמנת שעוד לא יצאה' }, { status: 400 })
  }
  let ids: string[] = []
  if (camp.pbx_campaign_id === 'multi') {
    const { data: recs } = await admin.from('voice_campaign_recipients').select('pbx_campaign_id').eq('campaign_id', id).not('pbx_campaign_id', 'is', null)
    ids = (recs || []).map((r) => r.pbx_campaign_id as string)
  } else if (camp.pbx_campaign_id) ids = [camp.pbx_campaign_id]

  const failed: string[] = []
  for (let i = 0; i < ids.length; i += 8) {
    const res = await Promise.all(ids.slice(i, i + 8).map((pid) => stopCampaign(pid).then(() => null).catch((e) => `${pid}: ${e?.message}`)))
    failed.push(...(res.filter(Boolean) as string[]))
  }
  if (failed.length === ids.length && ids.length) return NextResponse.json({ error: `הביטול נכשל: ${failed[0]}` }, { status: 502 })
  await admin.from('voice_campaigns').update({
    status: 'cancelled', error: failed.length ? `${failed.length} לא בוטלו` : null,
  }).eq('id', id)
  return NextResponse.json({ ok: true, cancelled: ids.length - failed.length, failed: failed.length })
}
