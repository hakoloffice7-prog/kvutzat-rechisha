import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readCallHistory, readOutboundCalls, normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// שיחות נכנסות של היום שלא נענו (קריאה בלבד מטכנוליין), עם שם הלקוח אם הוא מוכר,
// וסימון אם כבר חזרו אליו (שיחה יוצאת שנענתה אחרי השיחה שלא נענתה)
// נחשבות "לא נענו" רק שיחות שהגיעו למזכירות ולא נענו, או שהשאירו הודעה.
// מי שניתק בתפריט הראשי לא נכלל — רבים מהם חוזרים אחרי צינתוק, שומעים את ההודעה ומנתקים
const MISSED_AT = ['מזכירות', 'השארת הודעה']

export async function GET() {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  try {
    const [inbound, outbound] = await Promise.all([readCallHistory(today, today), readOutboundCalls(today, today)])
    const inCalls: any[] = inbound?.calls || []
    const outCalls: any[] = outbound?.calls || []

    // לכל טלפון: מתי ענו לו (נכנסת שנענתה / יוצאת שנענתה)
    const answeredAt = new Map<string, number>()
    const mark = (p: string | null, t: number) => { if (p && t > (answeredAt.get(p) || 0)) answeredAt.set(p, t) }
    for (const c of inCalls) if ((c.recordings || []).length) mark(normalizePhone(c.phone || ''), c.end || c.start)
    for (const c of outCalls) if (c.answered) mark(normalizePhone(c.target || ''), c.time)

    const byPhone = new Map<string, { phone: string; first: number; last: number; attempts: number; lastName: string }>()
    for (const c of inCalls) {
      const phone = normalizePhone(c.phone || '')
      if (!phone || (c.recordings || []).length) continue
      if (!MISSED_AT.some((n) => (c.lastName || '').includes(n))) continue
      const row = byPhone.get(phone)
      if (row) { row.attempts++; row.first = Math.min(row.first, c.start); if (c.start > row.last) { row.last = c.start; row.lastName = c.lastName || '' } }
      else byPhone.set(phone, { phone, first: c.start, last: c.start, attempts: 1, lastName: c.lastName || '' })
    }

    // התאמה לדיירים לפי טלפון
    const { data: residents } = await supabase.from('residents').select('id, name, phone, phone2')
    const residentByPhone = new Map<string, { id: string; name: string }>()
    for (const r of residents || []) for (const p of [r.phone, r.phone2]) { const n = normalizePhone(p || ''); if (n) residentByPhone.set(n, { id: r.id, name: r.name }) }

    const missed = Array.from(byPhone.values())
      .map((m) => ({ ...m, resident: residentByPhone.get(m.phone) || null, handled: (answeredAt.get(m.phone) || 0) > m.last }))
      .sort((a, b) => Number(a.handled) - Number(b.handled) || b.last - a.last)
    return NextResponse.json({ ok: true, date: today, missed })
  } catch (e: any) {
    console.error('pbx missed failed', e?.message)
    return NextResponse.json({ error: e?.message || 'שגיאה בקריאה מהמרכזיה' }, { status: 502 })
  }
}
