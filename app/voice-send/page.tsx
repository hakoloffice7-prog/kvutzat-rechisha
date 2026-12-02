'use client'

// הודעה קולית לקבוצה: בוחרים נמענים (לקוחות לפי מוצר/עיר/סטטוס + מספרים חופשיים), הודעה בטקסט או בהקלטה,
// מה כל מקש עושה — ושולחים דרך טכנוליין. התשובות (מי הקיש מה) נרשמות ומוצגות כאן, ליד כל נמען.
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Loader2, Mic, Square, Send, PhoneCall, Calculator, FileSpreadsheet, Trash2, Printer } from 'lucide-react'
import { MultiSelect } from '@/components/MultiSelect'
import { STATUS_LABELS, STATUS_ORDER, formatStatusDate, fullAddress } from '@/lib/utils'
import { usePhoneNames } from '@/lib/usePhoneNames'
import { KEY_ACTION_LABELS, MAX_RECIPIENTS, ROUTE_TARGETS, PERSONAL_VARS, hasPersonalVars, renderPersonal, type KeyAction, type KeysMap } from '@/lib/voiceCampaign'

type Option = { id: string; name: string }
type OrderRow = {
  id: string; order_number: number | null; status: string; category_id: string | null
  residents: { id: string; name: string; phone: string | null; phone2: string | null; address: string | null; floor: string | null; apartment: string | null; projects: { city_id: string } | null } | null
}
type Campaign = { id: string; title: string; message: string; keys: KeysMap; is_test: boolean; recipients_count: number; status: string; error: string | null; created_by_name: string | null; created_at: string; scheduled_for: string | null }

const DEFAULT_KEYS: KeysMap = {
  '1': { action: 'answer', label: 'מעוניין, היום מתאים' },
  '2': { action: 'answer', label: 'מעוניין, בקבוצה הבאה' },
  '3': { action: 'answer', label: 'לא מעוניין' },
  '4': { action: 'secretary', label: 'ביקש לדבר עם המזכירות' },
}
const digitsOf = (p: string) => p.replace(/\D/g, '')

// המרה של כל הקלטה (מהמיקרופון או מקובץ) ל-WAV מונו 8kHz — הפורמט הבטוח למרכזיה
async function toWav(blob: Blob): Promise<{ wav: Blob; seconds: number }> {
  const ctx = new AudioContext()
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
  await ctx.close()
  const rate = 8000
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate)
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  const pcm = rendered.getChannelData(0)
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const v = new DataView(buf)
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true) }
  return { wav: new Blob([buf], { type: 'audio/wav' }), seconds: Math.round(decoded.duration) }
}

export default function VoiceSendPage() {
  const supabase = createClient()
  const [cities, setCities] = useState<Option[]>([])
  const [categories, setCategories] = useState<Option[]>([])
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(true)

  // נמענים
  const [cityIds, setCityIds] = useState<string[]>([])
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [statuses, setStatuses] = useState<string[]>([])
  const [includePhone2, setIncludePhone2] = useState(false)
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [freeText, setFreeText] = useState('')
  const ownerOf = usePhoneNames()

  // הודעה
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState<'text' | 'audio'>('text')
  const [text, setText] = useState('')
  const [audio, setAudio] = useState<{ wav: Blob; seconds: number; url: string } | null>(null)
  const [recording, setRecording] = useState(false)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  function insertVar(name: string) {
    const el = textRef.current
    const token = `{${name}}`
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    setText(text.slice(0, start) + token + text.slice(end))
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length) })
  }
  const [keys, setKeys] = useState<KeysMap>(DEFAULT_KEYS)
  const [dialRetries, setDialRetries] = useState(3)
  const [testPhone, setTestPhone] = useState('')
  // שליחה מתוזמנת (שעון מקומי, YYYY-MM-DDTHH:MM); ריק = עכשיו
  const [sendAt, setSendAt] = useState('')
  const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const inMinutes = (m: number) => setSendAt(localKey(new Date(Date.now() + m * 60000)))
  const sendAtText = sendAt ? new Date(sendAt).toLocaleString('he-IL', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

  const [busy, setBusy] = useState<'' | 'demo' | 'test' | 'send'>('')
  const [msg, setMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)

  // היסטוריה ותוצאות
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [details, setDetails] = useState<{ recipients: any[]; answers: any[]; calls: any[] } | null>(null)

  async function loadCampaigns() {
    const { data } = await supabase.from('voice_campaigns').select('*').order('created_at', { ascending: false }).limit(30)
    setCampaigns((data as Campaign[]) || [])
  }

  useEffect(() => {
    ;(async () => {
      const [{ data: c }, { data: cats }, { data: ords }] = await Promise.all([
        supabase.from('cities').select('id, name').order('name'),
        supabase.from('categories').select('id, name').order('name'),
        supabase.from('orders').select('id, order_number, status, category_id, residents(id, name, phone, phone2, address, floor, apartment, projects(city_id))').neq('status', 'cancelled'),
      ])
      setCities(c || [])
      setCategories(cats || [])
      setOrders((ords as unknown as OrderRow[]) || [])
      setLoading(false)
    })()
    loadCampaigns()
  }, [])

  // רשימת הנמענים מהמערכת לפי הסינון (טלפון אחד = נמען אחד)
  const filtered = useMemo(() => {
    if (!cityIds.length && !categoryIds.length && !statuses.length) return []
    const byPhone = new Map<string, { phone: string; name: string; residentId: string; orderId: string; category: string; status: string; vars: Record<string, string> }>()
    const catName = new Map(categories.map((c) => [c.id, c.name]))
    for (const o of orders) {
      const r = o.residents
      if (!r) continue
      if (cityIds.length && !cityIds.includes(r.projects?.city_id || '')) continue
      if (categoryIds.length && !categoryIds.includes(o.category_id || '')) continue
      if (statuses.length && !statuses.includes(o.status)) continue
      for (const p of [r.phone, includePhone2 ? r.phone2 : null]) {
        const d = digitsOf(p || '')
        if (d.length < 9 || byPhone.has(d)) continue
        const category = catName.get(o.category_id || '') || ''
        byPhone.set(d, { phone: d, name: r.name, residentId: r.id, orderId: o.id, category, status: o.status,
          vars: { 'שם': r.name, 'מספר_הזמנה': o.order_number ? String(o.order_number) : '', 'מוצר': category, 'כתובת': fullAddress(r) } })
      }
    }
    return Array.from(byPhone.values()).sort((a, b) => a.name.localeCompare(b.name, 'he'))
  }, [orders, categories, cityIds, categoryIds, statuses, includePhone2])

  // מספרים חופשיים: שורה לכל מספר, אפשר להוסיף שם אחרי פסיק
  const freeRecipients = useMemo(() => freeText.split('\n').map((line) => {
    const [p, ...rest] = line.split(/[,\t]/)
    const phone = digitsOf(p || '')
    // מספר שכבר במערכת — השם של הלקוח נכנס לבד (אם לא נכתב שם אחר)
    const owner = ownerOf(phone)
    const name = rest.join(' ').trim() || owner?.name || undefined
    return { phone, name, residentId: owner?.id || null, vars: { 'שם': name || '' } as Record<string, string> }
  }).filter((r) => r.phone.length >= 9), [freeText, ownerOf])

  const selected = filtered.filter((r) => !unchecked.has(r.phone))
  const allRecipients = [
    ...selected.map((r) => ({ phone: r.phone, name: r.name, residentId: r.residentId, orderId: r.orderId, vars: r.vars })),
    ...freeRecipients.filter((f) => !selected.some((s) => s.phone === f.phone)),
  ]

  async function startRecording() {
    setMsg(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        try { const r = await toWav(new Blob(chunks)); setAudio({ ...r, url: URL.createObjectURL(r.wav) }) } catch { setMsg({ type: 'error', text: 'לא הצלחנו לעבד את ההקלטה' }) }
      }
      rec.start()
      recorderRef.current = rec
      setRecording(true)
    } catch {
      setMsg({ type: 'error', text: 'אין גישה למיקרופון. צריך לאשר בדפדפן שימוש במיקרופון.' })
    }
  }
  function stopRecording() {
    recorderRef.current?.stop()
    setRecording(false)
  }
  async function pickFile(file: File | undefined) {
    if (!file) return
    setMsg(null)
    try { const r = await toWav(file); setAudio({ ...r, url: URL.createObjectURL(r.wav) }) } catch { setMsg({ type: 'error', text: 'לא הצלחנו לקרוא את הקובץ. נסו קובץ WAV או MP3.' }) }
  }

  function setKey(d: string, patch: Partial<{ action: KeyAction; label: string; reply: string; target: string }>) {
    setKeys((prev) => {
      const cur = prev[d] || { action: 'none' as KeyAction }
      const next = { ...prev, [d]: { ...cur, ...patch } }
      if (next[d].action === 'none') delete next[d]
      return next
    })
  }

  async function submit(kind: 'demo' | 'test' | 'send') {
    setMsg(null)
    if (mode === 'text' && !text.trim()) return setMsg({ type: 'error', text: 'כתבו את נוסח ההודעה' })
    if (mode === 'audio' && !audio) return setMsg({ type: 'error', text: 'הקליטו או צרפו קובץ הקלטה' })
    if (kind !== 'test' && !allRecipients.length) return setMsg({ type: 'error', text: 'לא נבחרו נמענים' })
    if (kind === 'test' && digitsOf(testPhone).length < 9) return setMsg({ type: 'error', text: 'הקלידו מספר טלפון לשיחת הבדיקה' })
    if (kind === 'send' && !confirm(sendAt
      ? `לתזמן את ההודעה ל-${allRecipients.length} נמענים, שתצא ב${sendAtText}?\nהשליחה עולה יחידות מהחשבון בטכנוליין.`
      : `לשלוח את ההודעה ל-${allRecipients.length} נמענים עכשיו?\nהשליחה עולה יחידות מהחשבון בטכנוליין.`)) return
    setBusy(kind)
    try {
      const fd = new FormData()
      fd.append('data', JSON.stringify({
        title: title.trim() || 'הודעה לקבוצה', text: mode === 'text' ? text : '', keys, dialRetries, mode: kind,
        recipients: allRecipients, testPhone, sendAt: kind === 'send' ? sendAt : '',
      }))
      if (mode === 'audio' && audio) fd.append('audio', audio.wav, 'message.wav')
      const res = await fetch('/api/pbx/campaign', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'השליחה נכשלה')
      const skipped = (json.errorPhones || 0) + (json.blockedPhones || 0)
      if (kind === 'demo') setMsg({ type: 'ok', text: `נבדק בלי לשלוח: ${json.phones} נמענים יקבלו את ההודעה${skipped ? ` (${skipped} מספרים לא תקינים או חסומים)` : ''}. עלות ${json.personal ? 'משוערת (לפי הנמען הראשון)' : 'משוערת'}: ${json.billing} יחידות${json.fileLong ? ` · אורך ההודעה ${json.fileLong} שניות` : ''}.` })
      else if (kind === 'test') setMsg({ type: 'ok', text: 'שיחת הבדיקה יצאה. הטלפון יצלצל בעוד כמה שניות — אפשר לנסות את המקשים.' })
      else setMsg({ type: 'ok', text: `${sendAt ? `ההודעה תוזמנה ל${sendAtText}` : 'ההודעה נשלחה'} ל-${json.phones} נמענים${skipped ? ` (${skipped} לא נשלחו — מספר לא תקין או חסום)` : ''}. התשובות יופיעו למטה.` })
      if (kind === 'send') setSendAt('')
      if (kind !== 'demo') { loadCampaigns(); if (json.id) openCampaign(json.id) }
    } catch (e: any) {
      setMsg({ type: 'error', text: e?.message || 'השליחה נכשלה' })
    }
    setBusy('')
  }

  async function cancelScheduled(c: Campaign) {
    if (!confirm(`לבטל את ההודעה "${c.title}" שמתוזמנת ל${new Date(c.scheduled_for || '').toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}?\nאחרי ביטול היא לא תצא, ואי אפשר להחזיר אותה.`)) return
    const res = await fetch('/api/pbx/campaign/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id }) })
    const json = await res.json().catch(() => ({}))
    setMsg(res.ok ? { type: 'ok', text: `ההודעה "${c.title}" בוטלה ולא תצא.` } : { type: 'error', text: json.error || 'הביטול נכשל' })
    loadCampaigns()
  }

  async function openCampaign(id: string, keep = false) {
    setOpenId(id)
    if (!keep) setDetails(null)
    const [{ data: recipients }, { data: answers }, report] = await Promise.all([
      supabase.from('voice_campaign_recipients').select('phone, name, resident_id').eq('campaign_id', id),
      supabase.from('voice_campaign_answers').select('phone, digit, label, answered_at, raw').eq('campaign_id', id).order('answered_at'),
      fetch(`/api/pbx/campaign/report?id=${id}`).then((r) => r.json()).catch(() => ({ calls: [] })),
    ])
    setDetails({ recipients: recipients || [], answers: answers || [], calls: report?.calls || [] })
  }

  // רענון אוטומטי של התוצאות כל 15 שניות כשהודעה פתוחה
  useEffect(() => {
    if (!openId) return
    const t = setInterval(() => openCampaign(openId, true), 15000)
    return () => clearInterval(t)
  }, [openId])

  const CALL_STATUS: Record<string, string> = { answered: 'ענה', noAnswer: 'לא ענה', busy: 'תפוס', failed: 'נכשל' }
  const openCamp = campaigns.find((x) => x.id === openId)
  // זמן בשעון ישראל (שניות מתחילת היום) ותאריך — להשוואה לשעת השיחה בדוח של טכנוליין
  const ilDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  const ilSecs = (iso: string) => { const [h, m, sec] = new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour12: false }).split(':').map(Number); return h * 3600 + m * 60 + sec }
  const hmsSecs = (t: string) => { const [h, m, sec] = (t || '').split(':').map(Number); return (h || 0) * 3600 + (m || 0) * 60 + (sec || 0) }
  const afterText = (mins: number) => mins < 1 ? 'מיד' : mins < 60 ? `${Math.round(mins)} דק' אחרי השליחה` : mins < 1440 ? `${Math.round(mins / 60)} שעות אחרי השליחה` : `${Math.round(mins / 1440)} ימים אחרי השליחה`
  type Ans = { label: string; at: string; after: string; callback: boolean }
  const detailRows: { phone: string; name: string | null; resident_id: string | null; answer: string; answeredAt: string; call: string; answers: Ans[]; callback: boolean }[] = (details?.recipients || []).map((r: any) => {
    const call = (details?.calls || []).find((c) => digitsOf(c.phone || '') === r.phone)
    const answeredCall = call?.status === 'answered'
    const callEnd = call?.lastCall ? hmsSecs(call.lastCall) + hmsSecs(`0:${call.duration || '0:0'}`) : 0
    const answers: Ans[] = (details?.answers || []).filter((a) => a.phone === r.phone).map((a) => {
      const sameDay = openCamp ? ilDay(a.answered_at) === ilDay(openCamp.created_at) : true
      // שיחה חוזרת: הנמען לא ענה לשיחה היוצאת, או שההקשה הגיעה יותר מ-2 דקות אחרי סוף השיחה היוצאת
      // המרכזיה מסמנת אם ההקשה הייתה בשיחה היוצאת (out) או כשהנמען התקשר בחזרה (in); אם אין סימון — לפי הזמנים
      const callType = String(a.raw?.PBXcallType || '').toLowerCase()
      const callback = callType ? callType !== 'out' : (!answeredCall || !sameDay || (callEnd > 0 && ilSecs(a.answered_at) > callEnd + 120))
      const mins = openCamp ? (new Date(a.answered_at).getTime() - new Date(openCamp.created_at).getTime()) / 60000 : 0
      return { label: a.label, at: a.answered_at, after: afterText(mins), callback }
    })
    const last = answers[answers.length - 1]
    const callText = !call ? '' : answeredCall ? `ענה${call.duration ? ` · הקשיב ${call.duration}` : ''}` : (CALL_STATUS[call.status] || call.status)
    return { ...r, answers, answer: last?.label || (answeredCall ? '' : ''), answeredAt: last?.at || '', callback: !!last?.callback, call: callText }
  })
  const answerCounts = detailRows.reduce((m, r) => { const k = r.answer || (r.call.startsWith('ענה') ? 'הקשיב ולא הקיש' : 'לא הקיש'); m[k] = (m[k] || 0) + 1; return m }, {} as Record<string, number>)
  const callbackCount = detailRows.filter((r) => r.callback).length

  // דוח מלא להדפסה / שמירה כ-PDF: פרטי ההודעה, סיכום התשובות וטבלת הנמענים
  function printReport() {
    const c = campaigns.find((x) => x.id === openId)
    if (!c || !detailRows.length) return
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch] as string))
    const answerText = (r: typeof detailRows[number]) => r.answer || (r.call.startsWith('ענה') ? 'הקשיב ולא הקיש' : 'לא הקיש')
    const keysText = Object.entries(c.keys || {}).map(([d, k]) => `${d} = ${k.label || KEY_ACTION_LABELS[k.action]}`).join(' · ')
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>${esc(`דוח – ${c.title}`)}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;margin:16px}h1{font-size:18px;margin:0 0 4px}.meta{color:#555;margin-bottom:8px}.box{border:1px solid #ddd;border-radius:6px;padding:8px;margin:8px 0;white-space:pre-wrap}.sum span{display:inline-block;background:#f3f4f6;border-radius:10px;padding:2px 8px;margin:2px}table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #ccc;padding:4px 6px;text-align:right}th{background:#f3f4f6}</style></head><body>
<h1>דוח הודעה קולית – ${esc(c.title)}</h1>
<div class="meta">נשלחה: ${esc(new Date(c.created_at).toLocaleString('he-IL'))}${c.created_by_name ? ` · על ידי ${esc(c.created_by_name)}` : ''} · ${c.recipients_count} נמענים</div>
<div class="box"><b>נוסח ההודעה:</b><br>${esc(c.message)}</div>
${keysText ? `<div class="meta"><b>מקשים:</b> ${esc(keysText)}</div>` : ''}
<div class="sum"><b>סיכום:</b> ${Object.entries(answerCounts).map(([k, n]) => `<span>${esc(k)}: <b>${n}</b></span>`).join('')}${callbackCount ? `<span>חזרו והקישו בשיחה חוזרת: <b>${callbackCount}</b></span>` : ''}</div>
<table><thead><tr><th>#</th><th>שם</th><th>טלפון</th><th>השיחה היוצאת</th><th>תשובה</th><th>מתי</th><th>שיחה חוזרת</th></tr></thead><tbody>
${detailRows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name || '')}</td><td dir="ltr">${esc(r.phone)}</td><td>${esc(r.call)}</td><td>${esc(answerText(r))}${r.answers.length > 1 ? ` (קודם: ${esc(r.answers.slice(0, -1).map((a) => a.label).join(', '))})` : ''}</td><td>${r.answeredAt ? esc(new Date(r.answeredAt).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) + ' · ' + esc(r.answers[r.answers.length - 1].after) : ''}</td><td>${r.callback ? 'כן' : ''}</td></tr>`).join('')}
</tbody></table>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`)
    w.document.close()
  }

  async function exportExcel() {
    const c = campaigns.find((x) => x.id === openId)
    if (!c || !detailRows.length) return
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.json_to_sheet(detailRows.map((r) => ({
      'שם': r.name || '', 'טלפון': r.phone, 'השיחה היוצאת': r.call, 'תשובה': r.answer || (r.call.startsWith('ענה') ? 'הקשיב ולא הקיש' : 'לא הקיש'),
      'מתי ענה': r.answeredAt ? new Date(r.answeredAt).toLocaleString('he-IL') : '', 'כמה זמן אחרי השליחה': r.answers.length ? r.answers[r.answers.length - 1].after : '',
      'שיחה חוזרת': r.callback ? 'כן' : '', 'תשובות קודמות': r.answers.slice(0, -1).map((a) => a.label).join(', '),
    })))
    const wb = XLSX.utils.book_new()
    wb.Workbook = { Views: [{ RTL: true }] }
    XLSX.utils.book_append_sheet(wb, ws, 'תשובות')
    XLSX.writeFile(wb, `תשובות - ${c.title.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`)
  }

  if (loading) return <div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-blue-600" /></div>

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">הודעה קולית לקבוצה</h1>
        <p className="text-gray-500 mt-1">בוחרים נמענים, כותבים או מקליטים הודעה, קובעים מה כל מקש עושה — ושולחים. מי שהקיש מה מופיע למטה.</p>
      </div>

      {/* 1. נמענים */}
      <Card>
        <CardHeader><CardTitle className="text-lg">1. למי לשלוח</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <MultiSelect label="מוצר" options={categories.map((c) => ({ value: c.id, label: c.name }))} selected={categoryIds} onChange={setCategoryIds} emptyLabel="כל המוצרים" pluralLabel="מוצרים" clearLabel="כל המוצרים" />
            <MultiSelect label="עיר" options={cities.map((c) => ({ value: c.id, label: c.name }))} selected={cityIds} onChange={setCityIds} emptyLabel="כל הערים" pluralLabel="ערים" clearLabel="כל הערים" />
            <MultiSelect label="סטטוס" options={STATUS_ORDER.filter((s) => s !== 'cancelled').map((s) => ({ value: s, label: STATUS_LABELS[s] }))} selected={statuses} onChange={setStatuses} emptyLabel="כל הסטטוסים" pluralLabel="סטטוסים" clearLabel="כל הסטטוסים" />
          </div>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={includePhone2} onChange={(e) => setIncludePhone2(e.target.checked)} />לשלוח גם לטלפון הנוסף</label>

          {filtered.length > 0 ? (
            <div className="border rounded-lg max-h-72 overflow-y-auto">
              <div className="flex items-center justify-between px-3 py-2 bg-gray-50 text-sm sticky top-0">
                <span>{selected.length} מתוך {filtered.length} מסומנים</span>
                <span className="flex gap-3">
                  <button className="text-blue-600 hover:underline" onClick={() => setUnchecked(new Set())}>סמן הכל</button>
                  <button className="text-blue-600 hover:underline" onClick={() => setUnchecked(new Set(filtered.map((r) => r.phone)))}>נקה הכל</button>
                </span>
              </div>
              {filtered.map((r) => (
                <label key={r.phone} className="flex items-center gap-3 px-3 py-1.5 border-t text-sm hover:bg-gray-50">
                  <input type="checkbox" checked={!unchecked.has(r.phone)} onChange={() => setUnchecked((prev) => { const n = new Set(prev); n.has(r.phone) ? n.delete(r.phone) : n.add(r.phone); return n })} />
                  <span className="font-medium">{r.name}</span>
                  <span className="text-gray-500" dir="ltr">{r.phone}</span>
                  <span className="text-xs text-gray-400">{r.category} · {STATUS_LABELS[r.status] || r.status}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500">בחרו מוצר, עיר או סטטוס כדי לראות את הלקוחות.</p>
          )}

          <div>
            <p className="text-sm font-medium mb-1">מספרים נוספים (לא חובה)</p>
            <textarea value={freeText} onChange={(e) => setFreeText(e.target.value)} rows={3} dir="rtl"
              placeholder={'מספר בכל שורה. אפשר להוסיף שם אחרי פסיק, למשל:\n0501234567, משה כהן'}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
            {freeRecipients.length > 0 && (
              <div className="text-xs text-gray-500 space-y-0.5">
                <p>{freeRecipients.length} מספרים נוספים:</p>
                {freeRecipients.map((r) => <p key={r.phone}><span dir="ltr">{r.phone}</span> — {r.name || <span className="text-gray-400">ללא שם</span>}{r.residentId ? ' (לקוח במערכת)' : ''}</p>)}
              </div>
            )}
          </div>
          <p className="text-sm font-semibold">סה״כ נמענים: {allRecipients.length}{allRecipients.length > MAX_RECIPIENTS ? ` — יותר מדי (עד ${MAX_RECIPIENTS})` : ''}</p>
        </CardContent>
      </Card>

      {/* 2. ההודעה */}
      <Card>
        <CardHeader><CardTitle className="text-lg">2. ההודעה</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div><p className="text-xs text-gray-500 mb-1">שם ההודעה (לזיהוי בדוחות)</p><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: רשתות מדידות 2.12 עפולה" /></div>
          <div className="flex gap-2">
            <Button variant={mode === 'text' ? 'default' : 'outline'} size="sm" onClick={() => setMode('text')}>טקסט שהמערכת מקריאה</Button>
            <Button variant={mode === 'audio' ? 'default' : 'outline'} size="sm" onClick={() => setMode('audio')}>הקלטה</Button>
          </div>
          {mode === 'text' && (
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="text-gray-500">הוספת פרט אישי לכל נמען:</span>
              {PERSONAL_VARS.map((v) => (
                <button key={v.name} type="button" onClick={() => insertVar(v.name)} className="rounded-full border border-blue-200 bg-blue-50 text-blue-700 px-2 py-0.5 hover:bg-blue-100">{v.description}</button>
              ))}
            </div>
          )}
          {mode === 'text' ? (
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6}
              placeholder={'שלום, מדברים מקבוצת הכל. מחר מגיע בעל מקצוע לביצוע מדידות לרשתות.\nאם אתם מעוניינים ויום זה מתאים לכם, אנא הקישו 1.\nאם אתם מעוניינים אך אינכם יכולים מחר ותרצו להצטרף לקבוצה הבאה, אנא הקישו 2.\nאם אינכם מעוניינים כלל, אנא הקישו 3.'}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" ref={textRef} />
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {!recording ? (
                  <Button variant="outline" size="sm" onClick={startRecording}><Mic className="h-4 w-4 ml-1" />הקלטה מהמיקרופון</Button>
                ) : (
                  <Button variant="destructive" size="sm" onClick={stopRecording}><Square className="h-4 w-4 ml-1" />עצור הקלטה</Button>
                )}
                <label className="text-sm text-blue-600 hover:underline cursor-pointer">
                  או צירוף קובץ הקלטה (WAV / MP3)
                  <input type="file" accept="audio/*" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
                </label>
              </div>
              {recording && <p className="text-sm text-red-600">● מקליטים... דברו ואז לחצו "עצור הקלטה"</p>}
              {audio && (
                <div className="flex items-center gap-3">
                  <audio controls src={audio.url} />
                  <span className="text-xs text-gray-500">{audio.seconds} שניות</span>
                  <button className="text-gray-400 hover:text-red-600" title="מחק הקלטה" onClick={() => setAudio(null)}><Trash2 className="h-4 w-4" /></button>
                </div>
              )}
            </div>
          )}

          {mode === 'text' && hasPersonalVars(text) && (
            <div className="rounded-md bg-blue-50 border border-blue-100 p-3 text-sm">
              <p className="text-xs text-blue-800 mb-1">כך ישמע {allRecipients[0]?.name || 'הנמען הראשון'}:</p>
              <p>{renderPersonal(text, (allRecipients[0] as any)?.vars || { 'שם': 'ישראל ישראלי', 'מספר_הזמנה': '1234', 'מוצר': 'רשתות', 'כתובת': 'רחוב הדוגמה 1' })}</p>
              <p className="text-xs text-gray-500 mt-1">כל נמען יקבל הודעה עם הפרטים שלו. בטכנוליין זה יופיע כהודעה נפרדת לכל נמען.</p>
            </div>
          )}
          <div>
            <p className="text-sm font-medium mb-2">מה כל מקש עושה</p>
            <div className="space-y-2">
              {['1', '2', '3', '4', '5', '6', '7', '8'].map((d) => {
                const k = keys[d]
                return (
                  <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-7 h-7 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center font-bold">{d}</span>
                    <select value={k?.action || 'none'} onChange={(e) => setKey(d, { action: e.target.value as KeyAction })} className="h-9 rounded-md border border-gray-200 bg-white px-2">
                      {(Object.keys(KEY_ACTION_LABELS) as KeyAction[]).map((a) => <option key={a} value={a}>{KEY_ACTION_LABELS[a]}</option>)}
                    </select>
                    {k?.action === 'answer' && (
                      <Input value={k.label || ''} onChange={(e) => setKey(d, { label: e.target.value })} placeholder="מה התשובה, למשל: מאשר" className="w-56 h-9" />
                    )}
                    {k?.action === 'route' && (
                      <>
                        <select value={k.target?.startsWith('phone:') ? 'phone' : (k.target || '')} onChange={(e) => setKey(d, { target: e.target.value === 'phone' ? 'phone:' : e.target.value })} className="h-9 rounded-md border border-gray-200 bg-white px-2">
                          <option value="">לאן להעביר?</option>
                          {ROUTE_TARGETS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                        {k.target?.startsWith('phone:') && (
                          <Input value={k.target.slice(6)} onChange={(e) => setKey(d, { target: `phone:${e.target.value}` })} placeholder="מספר טלפון" className="w-40 h-9" dir="ltr" />
                        )}
                      </>
                    )}
                    {(k?.action === 'answer' || k?.action === 'secretary' || k?.action === 'route') && (
                      <Input value={k.reply || ''} onChange={(e) => setKey(d, { reply: e.target.value })} placeholder={k.action === 'answer' ? 'מה הלקוח ישמע אחרי ההקשה (לא חובה)' : 'מה ישמע לפני ההעברה (לא חובה)'} className="flex-1 min-w-[200px] h-9" />
                    )}
                  </div>
                )
              })}
              <p className="text-xs text-gray-500">מקש 9 שמור במרכזיה ל"הסר אותי מהרשימה". אחרי הקשה על תשובה הלקוח שומע "תודה, תשובתך נרשמה" (או מה שכתבתם) והשיחה מסתיימת.</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-sm">
            <span>ניסיונות חיוג למי שלא ענה:</span>
            <select value={dialRetries} onChange={(e) => setDialRetries(Number(e.target.value))} className="h-9 rounded-md border border-gray-200 bg-white px-2">
              {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="text-xs text-gray-500">(20 דקות בין ניסיון לניסיון, רק בין 8:00 ל-23:00)</span>
          </div>
        </CardContent>
      </Card>

      {/* 3. שליחה */}
      <Card>
        <CardHeader><CardTitle className="text-lg">3. בדיקה ושליחה</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">מתי לשלוח:</span>
            <Button variant={!sendAt ? 'default' : 'outline'} size="sm" onClick={() => setSendAt('')}>עכשיו</Button>
            <Button variant="outline" size="sm" onClick={() => inMinutes(30)}>בעוד חצי שעה</Button>
            <Button variant="outline" size="sm" onClick={() => inMinutes(60)}>בעוד שעה</Button>
            <input type="datetime-local" value={sendAt} onChange={(e) => setSendAt(e.target.value)} className="h-9 rounded-md border border-gray-200 px-2" dir="ltr" />
            {sendAt && <span className="text-blue-700">תצא ב{sendAtText}</span>}
          </div>
          <p className="text-xs text-gray-500">אפשר לתזמן עד 21 יום קדימה. שיחת בדיקה ובדיקת מחיר יוצאות תמיד מיד.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="הטלפון שלכם לבדיקה" className="w-48 h-9" dir="ltr" />
            <Button variant="outline" onClick={() => submit('test')} disabled={!!busy}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4 ml-1" />}שיחת בדיקה</Button>
            <Button variant="outline" onClick={() => submit('demo')} disabled={!!busy}>{busy === 'demo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calculator className="h-4 w-4 ml-1" />}בדיקת מחיר (בלי לשלוח)</Button>
            <Button onClick={() => submit('send')} disabled={!!busy || !allRecipients.length || allRecipients.length > MAX_RECIPIENTS} className="bg-green-600 hover:bg-green-700">
              {busy === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 ml-1" />}{sendAt ? 'תזמן' : 'שלח'} ל-{allRecipients.length} נמענים
            </Button>
          </div>
          {msg && <p className={`text-sm ${msg.type === 'ok' ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
        </CardContent>
      </Card>

      {/* היסטוריה ותוצאות */}
      <Card>
        <CardHeader><CardTitle className="text-lg">הודעות שנשלחו ותשובות</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {campaigns.length === 0 ? <p className="text-sm text-gray-500">עוד לא נשלחו הודעות מכאן.</p> : (
            <ul className="divide-y">
              {campaigns.map((c) => (
                <li key={c.id}>
                  <button onClick={() => openId === c.id ? setOpenId(null) : openCampaign(c.id)} className="w-full text-right py-2 hover:bg-gray-50 px-1 rounded flex items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{c.title}</span>
                      {c.is_test && <span className="text-xs text-gray-500 mr-2">(בדיקה)</span>}
                      {c.status === 'failed' && <span className="text-xs text-red-600 mr-2">נכשל: {c.error}</span>}
                      {c.status === 'cancelled' && <span className="text-xs text-gray-500 mr-2">❌ בוטל</span>}
                      {c.scheduled_for && c.status !== 'cancelled' && <span className={`text-xs mr-2 ${new Date(c.scheduled_for) > new Date() ? 'text-blue-700' : 'text-gray-500'}`}>{new Date(c.scheduled_for) > new Date() ? '⏰ מתוזמן ל' : 'תוזמן ל'}{new Date(c.scheduled_for).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>}
                    </span>
                    <span className="text-xs text-gray-500">{formatStatusDate(c.created_at)} · {c.recipients_count} נמענים{c.created_by_name ? ` · ${c.created_by_name}` : ''}</span>
                  </button>
                  {c.status === 'scheduled' && c.scheduled_for && new Date(c.scheduled_for) > new Date() && (
                    <button onClick={() => cancelScheduled(c)} className="text-xs text-red-600 hover:underline mr-1 mb-1">בטל את השליחה המתוזמנת</button>
                  )}
                  {openId === c.id && (
                    <div className="pb-3">
                      {!details ? <Loader2 className="h-5 w-5 animate-spin text-blue-600" /> : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            {Object.entries(answerCounts).map(([k, n]) => <span key={k} className="rounded-full bg-gray-100 px-2 py-0.5">{k}: <b>{n}</b></span>)}
                            {callbackCount > 0 && <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5">חזרו והקישו בשיחה חוזרת: <b>{callbackCount}</b></span>}
                            <Button variant="outline" size="sm" onClick={exportExcel}><FileSpreadsheet className="h-4 w-4 ml-1" />אקסל</Button>
                            <Button variant="outline" size="sm" onClick={printReport}><Printer className="h-4 w-4 ml-1" />דוח PDF / הדפסה</Button>
                            <Button variant="outline" size="sm" onClick={() => openCampaign(c.id, true)}>רענן</Button>
                            <span className="text-xs text-gray-400">מתעדכן לבד כל 15 שניות</span>
                          </div>
                          <table className="w-full text-sm">
                            <thead className="bg-gray-50 text-gray-600"><tr><th className="text-right p-2">שם</th><th className="text-right p-2">טלפון</th><th className="text-right p-2">השיחה היוצאת</th><th className="text-right p-2">תשובה</th><th className="text-right p-2">מתי ואיך</th></tr></thead>
                            <tbody>{detailRows.map((r) => (
                              <tr key={r.phone} className="border-b">
                                <td className="p-2">{r.resident_id ? <Link href={`/residents/${r.resident_id}`} className="hover:text-blue-600">{r.name}</Link> : (r.name || '—')}</td>
                                <td className="p-2" dir="ltr">{r.phone}</td>
                                <td className="p-2">{r.call || '—'}</td>
                                <td className="p-2">
                                  {r.answer ? <span className="font-medium text-blue-700">{r.answer}</span> : <span className="text-gray-400">{r.call.startsWith('ענה') ? 'הקשיב ולא הקיש' : 'לא הקיש'}</span>}
                                  {r.answers.length > 1 && <div className="text-[11px] text-gray-500">קודם: {r.answers.slice(0, -1).map((a) => a.label).join(', ')}</div>}
                                </td>
                                <td className="p-2 text-xs text-gray-500">
                                  {r.answeredAt && <>
                                    {new Date(r.answeredAt).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                    {' · '}{r.answers[r.answers.length - 1].after}
                                    {r.callback && <span className="mr-1 rounded bg-amber-100 text-amber-800 px-1">חזר והקיש בשיחה חוזרת</span>}
                                  </>}
                                </td>
                              </tr>
                            ))}</tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
