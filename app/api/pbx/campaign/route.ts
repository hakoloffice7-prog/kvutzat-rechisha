import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone, runCampaign } from '@/lib/integration/pbx'
import { MAX_RECIPIENTS, type KeysMap } from '@/lib/voiceCampaign'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Recipient = { phone: string; name?: string; residentId?: string | null; orderId?: string | null }

// שליחת הודעה קולית לקבוצה. multipart: data (JSON) + audio (WAV, לא חובה).
// data: { title, text?, recipients[], keys, dialRetries, mode: 'demo' | 'test' | 'send', testPhone? }
export async function POST(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).single()

  const form = await request.formData().catch(() => null)
  let data: any = null
  try { data = JSON.parse(String(form?.get('data') || '')) } catch {}
  if (!data) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  const audio = form?.get('audio')
  const wav = audio instanceof Blob && audio.size > 0 ? audio : undefined
  const text = typeof data.text === 'string' ? data.text.trim() : ''
  if (!wav && !text) return NextResponse.json({ error: 'צריך לכתוב הודעה או לצרף הקלטה' }, { status: 400 })
  if (wav && wav.size > 4_000_000) return NextResponse.json({ error: 'ההקלטה ארוכה מדי' }, { status: 400 })
  const title = String(data.title || '').trim() || 'הודעה לקבוצה'
  const mode: 'demo' | 'test' | 'send' = data.mode === 'send' ? 'send' : data.mode === 'test' ? 'test' : 'demo'

  // נמענים: ניקוי ומניעת כפילויות
  const seen = new Set<string>()
  const recipients: Recipient[] = []
  const source: Recipient[] = mode === 'test' ? [{ phone: String(data.testPhone || ''), name: 'שיחת בדיקה' }] : (Array.isArray(data.recipients) ? data.recipients : [])
  for (const r of source) {
    const phone = normalizePhone(String(r?.phone || ''))
    if (!phone || seen.has(phone)) continue
    seen.add(phone)
    recipients.push({ phone, name: r.name ? String(r.name).slice(0, 80) : undefined, residentId: r.residentId || null, orderId: r.orderId || null })
  }
  if (!recipients.length) return NextResponse.json({ error: mode === 'test' ? 'מספר הטלפון לבדיקה לא תקין' : 'אין נמענים עם טלפון תקין' }, { status: 400 })
  if (recipients.length > MAX_RECIPIENTS) return NextResponse.json({ error: `אפשר לשלוח עד ${MAX_RECIPIENTS} נמענים בפעם אחת` }, { status: 400 })

  const keys: KeysMap = {}
  for (let d = 1; d <= 8; d++) {
    const k = data.keys?.[String(d)]
    if (!k || !['answer', 'replay', 'secretary', 'route'].includes(k.action)) continue
    let target: string | undefined
    if (k.action === 'route') {
      const t = String(k.target || '')
      if (/^\/[1-9]$/.test(t)) target = t
      else if (t.startsWith('phone:') && normalizePhone(t.slice(6))) target = `phone:${normalizePhone(t.slice(6))}`
      else return NextResponse.json({ error: `במקש ${d} צריך לבחור לאן להעביר (שלוחה או טלפון תקין)` }, { status: 400 })
    }
    keys[String(d)] = { action: k.action, label: String(k.label || '').slice(0, 60), reply: String(k.reply || '').slice(0, 200), ...(target ? { target } : {}) }
  }
  const dialRetries = Number(data.dialRetries) || 3
  const phones = recipients.map((r) => r.phone)
  const origin = new URL(request.url).origin

  try {
    if (mode === 'demo') {
      const keysAction: Record<string, string> = {}
      for (const [d, k] of Object.entries(keys)) keysAction[d] = k.action === 'replay' ? 'replay' : `apiUrl-${origin}/api/pbx/answer`
      const r = await runCampaign({ phones, title, text, wav, keysAction, dialRetries, demo: true })
      return NextResponse.json({ ok: true, demo: true, phones: r.phones, errorPhones: r.errorPhones, blockedPhones: r.blockedPhones, billing: r.billing, accountSum: r.accountSum, fileLong: r.fileLong })
    }

    const admin = createAdminClient()
    const { data: camp, error } = await admin.from('voice_campaigns').insert({
      title, message: text || '(הקלטה)', keys, is_test: mode === 'test', recipients_count: recipients.length,
      status: 'sending', created_by: user.id, created_by_name: profile?.full_name || user.email || null,
    }).select('id, token').single()
    if (error || !camp) throw new Error('שמירת ההודעה נכשלה')

    const answerUrl = `${origin}/api/pbx/answer?c=${camp.id}&t=${camp.token}`
    const keysAction: Record<string, string> = {}
    for (const [d, k] of Object.entries(keys)) keysAction[d] = k.action === 'replay' ? 'replay' : `apiUrl-${answerUrl}`

    await admin.from('voice_campaign_recipients').insert(recipients.map((r) => ({ campaign_id: camp.id, phone: r.phone, name: r.name || null, resident_id: r.residentId || null, order_id: r.orderId || null })))
    try {
      const r = await runCampaign({ phones, title: mode === 'test' ? `בדיקה: ${title}` : title, text, wav, keysAction, dialRetries: mode === 'test' ? 0 : dialRetries })
      await admin.from('voice_campaigns').update({ status: 'sent', pbx_campaign_id: r.campaignId != null ? String(r.campaignId) : null }).eq('id', camp.id)
      return NextResponse.json({ ok: true, id: camp.id, phones: r.phones, errorPhones: r.errorPhones, blockedPhones: r.blockedPhones, billing: r.billing })
    } catch (e: any) {
      await admin.from('voice_campaigns').update({ status: 'failed', error: e?.message || 'failed' }).eq('id', camp.id)
      throw e
    }
  } catch (e: any) {
    console.error('voice campaign failed', mode, e?.message)
    return NextResponse.json({ error: e?.message || 'השליחה נכשלה' }, { status: 502 })
  }
}
