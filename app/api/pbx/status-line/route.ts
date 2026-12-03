import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'

// "שלוחת סטטוס": לקוח מתקשר ושומע באיזה שלב ההזמנה שלו.
// טכנוליין (שלוחת API) פונים לכאן בכל שלב בשיחה (GET), עם PBXphone ועם תשובות התפריט שאספנו (pick / again).
// אין אימות במודול ה-API של טכנוליין — הכתובת עצמה מכילה טוקן סודי (STATUS_LINE_TOKEN).

const CLOSED = new Set(['done', 'profit_received', 'cancelled'])
const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
const HE_MONTHS = ['בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני', 'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר']

function sayDate(date: string | null, time?: string | null) {
  if (!date) return ''
  const [y, m, d] = date.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const t = time ? ` בשעה ${time.slice(0, 5)}` : ''
  return ` ביום ${HE_DAYS[dow]}, ${d} ${HE_MONTHS[m - 1]}${t}`
}

function statusText(o: any) {
  switch (o.status) {
    case 'inquiring': return 'הפנייה התקבלה, ונציג יחזור אליכם'
    case 'interested': return 'נרשמתם, וממתינים לתיאום'
    case 'awaiting_selection': return 'ממתינים לבחירת דגם'
    case 'selection_approved': return 'הדגם אושר, וממתינים לתיאום מדידה'
    case 'measurement_scheduled': return o.measured_at ? `נקבעה מדידה${sayDate(o.measured_at, o.measurement_planned_time)}` : 'ממתינים לקביעת מועד מדידה'
    case 'measured': return 'בוצעה מדידה'
    case 'awaiting_quote': return 'ממתינה להצעת מחיר'
    case 'awaiting_approval': return 'נשלחה הצעת מחיר, וממתינה לאישורכם'
    case 'quoted': return 'ההזמנה אושרה ונמצאת בהכנה'
    case 'delivery_scheduled': return o.installation_planned_date ? `נקבעה התקנה${sayDate(o.installation_planned_date, o.installation_planned_time)}` : 'ממתינים לקביעת מועד התקנה'
    case 'done': case 'profit_received': return 'ההזמנה בוצעה'
    default: return 'ההזמנה בטיפול'
  }
}

const say = (text: string) => ({ type: 'simpleMessage', files: [{ text }] })
const toMainMenu = (text?: string) => [...(text ? [say(text)] : []), { type: 'goTo', goTo: '/', extensionPathChange: '/' }]

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams
  const token = process.env.STATUS_LINE_TOKEN
  if (!token || p.get('k') !== token) return NextResponse.json({ type: 'hangup' })
  if ((p.get('PBXcallStatus') || '').toUpperCase() === 'HANGUP') return NextResponse.json({ ok: true })

  const phone = normalizePhone(p.get('PBXphone') || '')
  if (!phone) return NextResponse.json(toMainMenu('לא זוהה המספר שממנו התקשרתם. מעבירים אתכם לתפריט הראשי.'))

  const admin = createAdminClient()
  const { data: residents } = await admin.from('residents').select('id, name').or(`phone.eq.${phone},phone2.eq.${phone}`)
  if (!residents?.length) return NextResponse.json(toMainMenu('לא מצאנו הזמנה למספר שממנו התקשרתם. מעבירים אתכם לתפריט הראשי.'))

  const { data: orders } = await admin.from('orders')
    .select('id, status, measured_at, measurement_planned_time, installation_planned_date, installation_planned_time, created_at, categories(name)')
    .in('resident_id', residents.map((r) => r.id))
    .order('created_at', { ascending: false })
  const open = (orders || []).filter((o: any) => !CLOSED.has(o.status)).slice(0, 8)
  const name = residents[0].name
  if (!open.length) return NextResponse.json(toMainMenu(`שלום ${name}. אין לכם כרגע הזמנות פתוחות. מעבירים אתכם לתפריט הראשי.`))

  const label = (o: any) => o.categories?.name || 'הזמנה'
  const pickMenu = (intro: string) => ({
    type: 'simpleMenu', name: 'pick', times: 2, timeout: 6, errorReturn: 'ERROR',
    enabledKeys: open.map((_, i) => String(i + 1)).join(','),
    files: [{ text: `${intro}${open.map((o, i) => `להזמנה של ${label(o)} הקישו ${i + 1}.`).join(' ')}` }],
  })
  const againMenu = {
    type: 'simpleMenu', name: 'again', times: 1, timeout: 6, errorReturn: 'ERROR', enabledKeys: '1,2',
    files: [{ text: 'לשמיעת הזמנה אחרת הקישו 1. לחזרה לתפריט הראשי הקישו 2.' }],
  }

  // הזמנה פתוחה אחת — מקריאים ישר
  if (open.length === 1) {
    return NextResponse.json(toMainMenu(`שלום ${name}. ההזמנה שלכם של ${label(open[0])}: ${statusText(open[0])}. תודה, מעבירים אתכם לתפריט הראשי.`))
  }

  const again = p.get('again')
  const pick = p.get('pick')
  if (again === '1') return NextResponse.json([{ ...pickMenu(''), removeParams: ['pick', 'again'] }])
  if (again) return NextResponse.json(toMainMenu('תודה, מעבירים אתכם לתפריט הראשי.'))
  if (pick && /^[1-8]$/.test(pick) && open[Number(pick) - 1]) {
    const o = open[Number(pick) - 1]
    return NextResponse.json([say(`ההזמנה של ${label(o)}: ${statusText(o)}.`), againMenu])
  }
  if (pick === 'ERROR') return NextResponse.json(toMainMenu('לא התקבלה בחירה. מעבירים אתכם לתפריט הראשי.'))
  return NextResponse.json([pickMenu(`שלום ${name}. יש לכם ${open.length} הזמנות פתוחות. `)])
}
