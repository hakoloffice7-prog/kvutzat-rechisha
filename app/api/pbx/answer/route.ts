import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone } from '@/lib/integration/pbx'
import { DEFAULT_REPLY, SECRETARY_REPLY, SECRETARY_ROUTER_ID, routeTargetLabel, type KeysMap } from '@/lib/voiceCampaign'

export const dynamic = 'force-dynamic'

// המרכזיה פונה לכאן כשנמען מקיש מקש בהודעה קולית קבוצתית (גם בשיחה חוזרת).
// מזהים את ההודעה לפי c + t (טוקן סודי), רושמים את התשובה ומחזירים מה להשמיע.
const hangup = () => NextResponse.json({ type: 'hangup' })

export async function GET(request: Request) {
  const url = new URL(request.url)
  const p = url.searchParams
  if ((p.get('PBXcallStatus') || '').toUpperCase() === 'HANGUP') return NextResponse.json({ ok: true })
  const id = p.get('c') || ''
  const token = p.get('t') || ''
  const digit = (p.get('digit') || '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(id) || !token || !/^[1-8]$/.test(digit)) return hangup()

  const admin = createAdminClient()
  const { data: camp } = await admin.from('voice_campaigns').select('id, token, keys').eq('id', id).maybeSingle()
  if (!camp || camp.token !== token) return hangup()
  const key = (camp.keys as KeysMap)?.[digit]
  if (!key) return hangup()

  const phone = normalizePhone(p.get('PBXphone') || p.get('phone') || '') || (p.get('PBXphone') || 'לא ידוע')
  await admin.from('voice_campaign_answers').insert({
    campaign_id: camp.id, phone, digit,
    label: key.action === 'secretary' ? (key.label || 'ביקש מזכירות')
      : key.action === 'route' ? (key.label || `הועבר ל${routeTargetLabel(key.target)}`)
      : (key.label || `הקיש ${digit}`),
    // הפרמטרים שהמרכזיה שלחה (בלי c/t) — לזיהוי שיחה חוזרת ולבדיקות
    raw: Object.fromEntries(Array.from(p.entries()).filter(([k]) => k !== 't' && k !== 'c')),
  })

  if (key.action === 'secretary') {
    return NextResponse.json([
      { type: 'simpleMessage', files: [{ text: key.reply || SECRETARY_REPLY }] },
      { type: 'queueRouting', routerId: SECRETARY_ROUTER_ID },
    ])
  }
  if (key.action === 'route' && key.target) {
    const intro = key.reply ? [{ type: 'simpleMessage', files: [{ text: key.reply }] }] : []
    if (key.target.startsWith('phone:')) {
      return NextResponse.json([...intro, { type: 'simpleRouting', dialPhone: key.target.slice(6) }])
    }
    // מעבר לשלוחה לפי הנתיב בתפריט הראשי (למשל "/2" = מטבחים)
    return NextResponse.json([...intro, { type: 'goTo', goTo: key.target, extensionPathChange: key.target }])
  }
  return NextResponse.json([
    { type: 'simpleMessage', files: [{ text: key.reply || DEFAULT_REPLY }] },
    { type: 'hangup' },
  ])
}
