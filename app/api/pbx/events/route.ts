import { NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'

// טכנוליין שולחים לכאן אירועי שיחה (waiting / answer / hangup / completed) של שיחות שמגיעות לניתוב
// (למשל מזכירות). חתימה: HMAC-SHA256 של "<timestamp>.<body>" במפתח ה-API של המערכת.
// משמש להקפצת "שיחה נכנסת" עם שם הלקוח במסך.
function validSignature(body: string, ts: string, sig: string) {
  const key = process.env.PBX_API_KEY
  if (!key || !ts || !sig) return false
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 600) return false
  const expected = 'sha256=' + createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')
  const a = Buffer.from(expected)
  const b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function POST(request: Request) {
  const raw = await request.text()
  if (!validSignature(raw, request.headers.get('x-ippbx-timestamp') || '', request.headers.get('x-ippbx-signature') || '')) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 })
  }
  let ev: any = null
  try { ev = JSON.parse(raw) } catch {}
  const callId = String(ev?.callId || '')
  if (!callId) return NextResponse.json({ ok: true })
  // רק שיחות נכנסות (בשיחה יוצאת משלוחה, phone הוא שם המשתמש של השלוחה)
  const phone = normalizePhone(String(ev.phone || ''))
  const admin = createAdminClient()
  const now = new Date().toISOString()

  if (ev.event === 'waiting') {
    if (!phone) return NextResponse.json({ ok: true })
    const { data: residents } = await admin.from('residents').select('id, name').or(`phone.eq.${phone},phone2.eq.${phone}`).limit(1)
    await admin.from('incoming_calls').upsert({
      call_id: callId, phone, target: String(ev.target || ''), status: 'ringing',
      resident_id: residents?.[0]?.id || null, resident_name: residents?.[0]?.name || null, updated_at: now,
    }, { onConflict: 'call_id', ignoreDuplicates: false })
  } else if (ev.event === 'answer') {
    await admin.from('incoming_calls').update({ status: 'answered', answer_phone: String(ev.answerPhone || ''), updated_at: now }).eq('call_id', callId)
  } else if (ev.event === 'hangup') {
    await admin.from('incoming_calls').update({ status: ev.status === 'ANSWER' ? 'ended' : 'missed', updated_at: now }).eq('call_id', callId).neq('status', 'ended')
  }
  return NextResponse.json({ ok: true })
}
