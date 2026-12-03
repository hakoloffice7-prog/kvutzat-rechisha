import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readCallHistory, readOutboundCalls, normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// שיחות נכנסות ויוצאות של לקוח (לפי הטלפונים שלו) ב-60 הימים האחרונים — לכרטיס הלקוח
export async function GET(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const phones = (new URL(request.url).searchParams.get('phones') || '').split(',').map((p) => normalizePhone(p)).filter(Boolean) as string[]
  if (!phones.length) return NextResponse.json({ ok: true, calls: [] })
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  const to = day(new Date())
  const from = day(new Date(Date.now() - 60 * 86400_000))
  try {
    const results = await Promise.all(phones.slice(0, 2).flatMap((p) => [
      readCallHistory(from, to, p).then((r: any) => (r?.calls || []).map((c: any) => ({
        dir: 'in', time: c.start, phone: c.phone, seconds: c.seconds, where: c.lastName || c.entryName || '',
        answered: (c.recordings || []).length > 0, recordings: (c.recordings || []).map((x: any) => x.recUrl),
      }))).catch(() => []),
      readOutboundCalls(from, to, p).then((r: any) => (r?.calls || []).map((c: any) => ({
        dir: 'out', time: c.time, phone: c.target, seconds: c.talkSeconds, where: c.source === 'campaign' ? 'קמפיין' : `שלוחה ${c.extension || ''}`,
        answered: !!c.answered, recordings: (c.recordings || []).map((x: any) => x.recUrl),
      }))).catch(() => []),
    ]))
    const calls = results.flat().sort((a: any, b: any) => b.time - a.time)
    return NextResponse.json({ ok: true, calls })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'שגיאה' }, { status: 502 })
  }
}
