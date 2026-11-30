import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readNumbers, readCallHistory, readOutboundCalls, readCampaigns, readCampaignReport } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DATE = /^\d{4}-\d{2}-\d{2}$/

// מנהל בלבד, קריאה בלבד: מספרים / שיחות נכנסות / שיחות יוצאות / קמפיינים / דוח קמפיין
export async function GET(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const url = new URL(request.url)
  const kind = url.searchParams.get('kind') || ''
  const from = url.searchParams.get('from') || ''
  const to = url.searchParams.get('to') || ''
  const id = url.searchParams.get('id') || ''
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) return NextResponse.json({ error: 'תאריך לא תקין' }, { status: 400 })

  try {
    let data: unknown
    if (kind === 'numbers') data = await readNumbers()
    else if (kind === 'inbound') data = await readCallHistory(from, to)
    else if (kind === 'outbound') data = await readOutboundCalls(from, to)
    else if (kind === 'campaigns') data = await readCampaigns(from, to)
    else if (kind === 'campaignReport' && /^\d+$/.test(id)) data = await readCampaignReport(id)
    else return NextResponse.json({ error: 'בקשה לא מוכרת' }, { status: 400 })
    await createAdminClient().from('pbx_tree_snapshots').insert({ kind, data })
    return NextResponse.json({ ok: true, data })
  } catch (e: any) {
    console.error('pbx read failed', kind, e?.message)
    return NextResponse.json({ error: e?.message || 'שגיאה בקריאה מהמרכזיה' }, { status: 502 })
  }
}
