import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone, runCampaign } from '@/lib/integration/pbx'
import { MAX_RECIPIENTS, hasPersonalVars, renderPersonal, type KeysMap, type PersonalVars } from '@/lib/voiceCampaign'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Recipient = { phone: string; name?: string; residentId?: string | null; orderId?: string | null; vars?: PersonalVars }

// מריץ פעולות במקביל במנות (כדי לא להעמיס על המרכזיה)
async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>) {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))))
  return out
}

// שליחת הודעה קולית לקבוצה. multipart: data (JSON) + audio (WAV, לא חובה).
// data: { title, text?, recipients[], keys, dialRetries, mode: 'demo' | 'test' | 'send', testPhone? }
// נוסח עם שדות אישיים ({שם}, {מספר_הזמנה}...) — נשלחת הודעה נפרדת לכל נמען עם הפרטים שלו.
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
  const personal = !wav && hasPersonalVars(text)

  // נמענים: ניקוי ומניעת כפילויות
  const clean = (list: any[]) => {
    const seen = new Set<string>()
    const out: Recipient[] = []
    for (const r of list) {
      const phone = normalizePhone(String(r?.phone || ''))
      if (!phone || seen.has(phone)) continue
      seen.add(phone)
      const vars: PersonalVars = {}
      if (r?.vars && typeof r.vars === 'object') for (const [k, v] of Object.entries(r.vars)) vars[k] = String(v ?? '').slice(0, 120)
      out.push({ phone, name: r.name ? String(r.name).slice(0, 80) : undefined, residentId: r.residentId || null, orderId: r.orderId || null, vars })
    }
    return out
  }
  const listed = clean(Array.isArray(data.recipients) ? data.recipients : [])
  // שיחת בדיקה: לטלפון שהוקלד, עם הפרטים של הנמען הראשון ברשימה (כדי לשמוע איך נשמע נוסח אישי)
  const recipients: Recipient[] = mode === 'test'
    ? clean([{ phone: data.testPhone, name: 'שיחת בדיקה', vars: listed[0]?.vars || { 'שם': 'ישראל ישראלי', 'מספר_הזמנה': '1234', 'מוצר': 'רשתות', 'כתובת': 'רחוב הדוגמה 1' } }])
    : listed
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
  // שליחה מתוזמנת: data.sendAt = 'YYYY-MM-DDTHH:MM' בשעון ישראל (מהשדה בדפדפן)
  let sendTime: string | undefined
  let scheduledFor: string | null = null
  if (mode === 'send' && typeof data.sendAt === 'string' && data.sendAt) {
    const m = data.sendAt.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
    if (!m) return NextResponse.json({ error: 'זמן התזמון לא תקין' }, { status: 400 })
    // הפרש שעון ישראל מ-UTC באותו רגע (שעון חורף/קיץ)
    const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
    const ilHour = Number(new Date(asUtc).toLocaleString('en-US', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }))
    const offsetH = ((ilHour - new Date(asUtc).getUTCHours()) + 24) % 24
    const when = new Date(asUtc - offsetH * 3600_000)
    const diff = when.getTime() - Date.now()
    if (diff < 60_000) return NextResponse.json({ error: 'זמן התזמון צריך להיות בעתיד' }, { status: 400 })
    if (diff > 21 * 86400_000) return NextResponse.json({ error: 'אפשר לתזמן עד 21 יום קדימה' }, { status: 400 })
    sendTime = `${m[1].slice(2)}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`
    scheduledFor = when.toISOString()
  }
  const origin = new URL(request.url).origin
  const textFor = (r: Recipient) => (personal ? renderPersonal(text, r.vars || {}) : text)

  try {
    if (mode === 'demo') {
      const keysAction: Record<string, string> = {}
      for (const [d, k] of Object.entries(keys)) keysAction[d] = k.action === 'replay' ? 'replay' : `apiUrl-${origin}/api/pbx/answer`
      if (!personal) {
        const r = await runCampaign({ phones: recipients.map((x) => x.phone), title, text, wav, keysAction, dialRetries, demo: true })
        return NextResponse.json({ ok: true, demo: true, phones: r.phones, errorPhones: r.errorPhones, blockedPhones: r.blockedPhones, billing: r.billing, accountSum: r.accountSum, fileLong: r.fileLong })
      }
      // נוסח אישי: בדיקת מחיר על הנמען הראשון והכפלה במספר הנמענים (הערכה)
      const r = await runCampaign({ phones: [recipients[0].phone], title, text: textFor(recipients[0]), keysAction, dialRetries, demo: true })
      const each = parseFloat(String(r.billing || '0').replace(/,/g, '')) || 0
      return NextResponse.json({ ok: true, demo: true, personal: true, sample: textFor(recipients[0]), phones: recipients.length, billing: (each * recipients.length).toFixed(2), accountSum: r.accountSum, fileLong: r.fileLong })
    }

    const admin = createAdminClient()
    const { data: camp, error } = await admin.from('voice_campaigns').insert({
      title, message: text || '(הקלטה)', keys, is_test: mode === 'test', recipients_count: recipients.length,
      status: 'sending', scheduled_for: scheduledFor, created_by: user.id, created_by_name: profile?.full_name || user.email || null,
    }).select('id, token').single()
    if (error || !camp) throw new Error('שמירת ההודעה נכשלה')

    const answerUrl = `${origin}/api/pbx/answer?c=${camp.id}&t=${camp.token}`
    const keysAction: Record<string, string> = {}
    for (const [d, k] of Object.entries(keys)) keysAction[d] = k.action === 'replay' ? 'replay' : `apiUrl-${answerUrl}`
    const runTitle = mode === 'test' ? `בדיקה: ${title}` : title
    const retries = mode === 'test' ? 0 : dialRetries

    try {
      if (!personal) {
        await admin.from('voice_campaign_recipients').insert(recipients.map((r) => ({ campaign_id: camp.id, phone: r.phone, name: r.name || null, resident_id: r.residentId || null, order_id: r.orderId || null })))
        const r = await runCampaign({ phones: recipients.map((x) => x.phone), title: runTitle, text, wav, keysAction, dialRetries: retries, sendTime })
        await admin.from('voice_campaigns').update({ status: sendTime ? 'scheduled' : 'sent', pbx_campaign_id: r.campaignId != null ? String(r.campaignId) : null }).eq('id', camp.id)
        return NextResponse.json({ ok: true, id: camp.id, phones: r.phones, errorPhones: r.errorPhones, blockedPhones: r.blockedPhones, billing: r.billing })
      }
      // נוסח אישי: הודעה נפרדת לכל נמען, עם הפרטים שלו
      const results = await inBatches(recipients, 8, async (r) => {
        const t = textFor(r)
        try {
          const res = await runCampaign({ phones: [r.phone], title: runTitle, text: t, keysAction, dialRetries: retries, sendTime })
          return { r, t, pbx: res.campaignId != null ? String(res.campaignId) : null, ok: true }
        } catch (e: any) {
          return { r, t, pbx: null, ok: false, err: e?.message as string }
        }
      })
      await admin.from('voice_campaign_recipients').insert(results.map(({ r, t, pbx }) => ({
        campaign_id: camp.id, phone: r.phone, name: r.name || null, resident_id: r.residentId || null, order_id: r.orderId || null, pbx_campaign_id: pbx, text_sent: t,
      })))
      const sent = results.filter((x) => x.ok).length
      const failed = results.filter((x) => !x.ok)
      await admin.from('voice_campaigns').update({
        status: sent ? (sendTime ? 'scheduled' : 'sent') : 'failed', pbx_campaign_id: 'multi',
        error: failed.length ? `${failed.length} לא נשלחו: ${failed[0].err || ''}`.slice(0, 300) : null,
      }).eq('id', camp.id)
      if (!sent) throw new Error(failed[0]?.err || 'השליחה נכשלה')
      return NextResponse.json({ ok: true, id: camp.id, phones: sent, errorPhones: failed.length, blockedPhones: 0 })
    } catch (e: any) {
      await admin.from('voice_campaigns').update({ status: 'failed', error: e?.message || 'failed' }).eq('id', camp.id)
      throw e
    }
  } catch (e: any) {
    console.error('voice campaign failed', mode, e?.message)
    return NextResponse.json({ error: e?.message || 'השליחה נכשלה' }, { status: 502 })
  }
}
