'use client'

// כרטיס לקוח: כל מה שקשור ללקוח במקום אחד — סיכום כספי, תשלומים, הערות מכל ההזמנות,
// שיחות (מטכנוליין) והודעות קוליות שקיבל ומה הקיש.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Loader2, PhoneIncoming, PhoneOutgoing } from 'lucide-react'
import { formatCurrency, formatStatusDate } from '@/lib/utils'
import { orderAmount, orderPaid } from '@/lib/orderMetrics'

type Tab = 'payments' | 'notes' | 'calls' | 'voice'
type OrderLite = {
  id: string; order_number: number | null; total_price: number | null; is_global_price: boolean | null; notes: string | null
  voice_notified_at: string | null; categories: { name: string } | null
  order_items: { customer_price: number | null }[]
  order_payments: { id: string; amount: number | null; paid_at: string | null; note: string | null; paid_to: string | null }[]
}

const phoneKey = (p: string | null | undefined) => { let d = (p || '').replace(/\D/g, ''); if (d.startsWith('972')) d = '0' + d.slice(3); return d }
const unixTime = (t: number) => new Date(t * 1000).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
const secs = (n: number) => `${Math.floor((n || 0) / 60)}:${String((n || 0) % 60).padStart(2, '0')}`

export function ResidentActivity({ residentId, phones }: { residentId: string; phones: (string | null)[] }) {
  const supabase = createClient()
  const [tab, setTab] = useState<Tab>('payments')
  const [orders, setOrders] = useState<OrderLite[] | null>(null)
  const [voice, setVoice] = useState<any[] | null>(null)
  const [calls, setCalls] = useState<any[] | null>(null)
  const [callsErr, setCallsErr] = useState('')
  const myPhones = phones.map(phoneKey).filter((p) => p.length >= 9)

  useEffect(() => {
    ;(async () => {
      const { data } = await supabase.from('orders')
        .select('id, order_number, total_price, is_global_price, notes, voice_notified_at, categories(name), order_items(customer_price), order_payments(id, amount, paid_at, note, paid_to)')
        .eq('resident_id', residentId).neq('status', 'cancelled')
      setOrders((data as unknown as OrderLite[]) || [])

      // הודעות קוליות קבוצתיות שהלקוח קיבל (לפי הדייר או לפי הטלפון) ומה הקיש
      const or = [`resident_id.eq.${residentId}`, ...myPhones.map((p) => `phone.eq.${p}`)].join(',')
      const { data: recs } = await supabase.from('voice_campaign_recipients').select('campaign_id, phone, voice_campaigns(title, created_at, is_test, status)').or(or)
      const ids = Array.from(new Set((recs || []).map((r: any) => r.campaign_id)))
      const { data: ans } = ids.length
        ? await supabase.from('voice_campaign_answers').select('campaign_id, phone, label, answered_at').in('campaign_id', ids).order('answered_at')
        : { data: [] as any[] }
      setVoice((recs || []).map((r: any) => {
        const mine = (ans || []).filter((a: any) => a.campaign_id === r.campaign_id && a.phone === r.phone)
        return { ...r, answer: mine[mine.length - 1]?.label || '', answeredAt: mine[mine.length - 1]?.answered_at || '' }
      }).sort((a: any, b: any) => (b.voice_campaigns?.created_at || '').localeCompare(a.voice_campaigns?.created_at || '')))
    })()
    if (myPhones.length) {
      fetch(`/api/pbx/calls-by-phone?phones=${myPhones.join(',')}`).then((r) => r.json())
        .then((j) => { if (j?.ok) setCalls(j.calls); else { setCalls([]); setCallsErr('לא הצלחנו לקרוא שיחות מהמרכזיה') } })
        .catch(() => { setCalls([]); setCallsErr('לא הצלחנו לקרוא שיחות מהמרכזיה') })
    } else setCalls([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [residentId])

  if (!orders) return <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-blue-600" /></div>

  const total = orders.reduce((s, o) => s + orderAmount(o as any), 0)
  const paid = orders.reduce((s, o) => s + Math.min(orderPaid(o as any), orderAmount(o as any)), 0)
  const payments = orders.flatMap((o) => o.order_payments.map((p) => ({ ...p, order: o })))
    .sort((a, b) => (b.paid_at || '').localeCompare(a.paid_at || ''))
  const notes = orders.flatMap((o) => (o.notes || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line, i) => ({ line, i, order: o })))
    .reverse()
  const purchaseMsgs = orders.filter((o) => o.voice_notified_at)

  const TABS: [Tab, string][] = [
    ['payments', `תשלומים (${payments.length})`],
    ['notes', `הערות מההזמנות (${notes.length})`],
    ['calls', `שיחות${calls ? ` (${calls.length})` : ''}`],
    ['voice', `הודעות קוליות (${(voice?.length || 0) + purchaseMsgs.length})`],
  ]
  const orderLabel = (o: OrderLite) => `${o.categories?.name || 'הזמנה'}${o.order_number ? ` #${o.order_number}` : ''}`

  return (
    <div className="space-y-4">
      {/* סיכום כספי של כל ההזמנות */}
      <div className="grid grid-cols-3 gap-3">
        <Card><CardContent className="p-3"><p className="text-xs text-gray-500">סה״כ הזמנות</p><p className="text-xl font-bold">{formatCurrency(total)}</p></CardContent></Card>
        <Card><CardContent className="p-3"><p className="text-xs text-gray-500">שולם</p><p className="text-xl font-bold text-green-600">{formatCurrency(paid)}</p></CardContent></Card>
        <Card><CardContent className="p-3"><p className="text-xs text-gray-500">יתרה לתשלום</p><p className={`text-xl font-bold ${total - paid > 0 ? 'text-red-600' : 'text-gray-400'}`}>{formatCurrency(Math.max(0, total - paid))}</p></CardContent></Card>
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap gap-1 border-b">
            {TABS.map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)}
                className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
                {label}
              </button>
            ))}
          </div>

          {tab === 'payments' && (payments.length === 0 ? <p className="text-sm text-gray-500">אין תשלומים</p> : (
            <table className="w-full text-sm">
              <thead className="text-gray-500"><tr><th className="text-right p-1">תאריך</th><th className="text-right p-1">סכום</th><th className="text-right p-1">הזמנה</th><th className="text-right p-1">שולם ל</th><th className="text-right p-1">הערה</th></tr></thead>
              <tbody>{payments.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="p-1">{formatStatusDate(p.paid_at)}</td>
                  <td className="p-1 font-medium">{formatCurrency(p.amount || 0)}</td>
                  <td className="p-1"><Link href={`/orders/${p.order.id}`} className="text-blue-600 hover:underline">{orderLabel(p.order)}</Link></td>
                  <td className="p-1">{p.paid_to === 'company' ? 'לחברה' : 'לספק'}</td>
                  <td className="p-1 text-gray-500">{p.note}</td>
                </tr>
              ))}</tbody>
            </table>
          ))}

          {tab === 'notes' && (notes.length === 0 ? <p className="text-sm text-gray-500">אין הערות בהזמנות</p> : (
            <ul className="space-y-1 text-sm">
              {notes.map((n) => (
                <li key={`${n.order.id}-${n.i}`} className="border-b pb-1">
                  <Link href={`/orders/${n.order.id}`} className="text-xs text-blue-600 hover:underline ml-2">{orderLabel(n.order)}</Link>
                  {n.line}
                </li>
              ))}
            </ul>
          ))}

          {tab === 'calls' && (!calls ? <Loader2 className="h-5 w-5 animate-spin text-blue-600" /> : calls.length === 0 ? (
            <p className="text-sm text-gray-500">{callsErr || 'אין שיחות ב-60 הימים האחרונים'}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-gray-500"><tr><th className="text-right p-1"></th><th className="text-right p-1">מתי</th><th className="text-right p-1">טלפון</th><th className="text-right p-1">איפה</th><th className="text-right p-1">נענתה</th><th className="text-right p-1">משך</th><th className="text-right p-1">הקלטה</th></tr></thead>
              <tbody>{calls.map((c, i) => (
                <tr key={i} className="border-t">
                  <td className="p-1">{c.dir === 'in' ? <PhoneIncoming className="h-4 w-4 text-green-600" /> : <PhoneOutgoing className="h-4 w-4 text-blue-600" />}</td>
                  <td className="p-1">{unixTime(c.time)}</td>
                  <td className="p-1" dir="ltr">{c.phone}</td>
                  <td className="p-1">{c.dir === 'in' ? `נכנסת · ${c.where}` : `יוצאת · ${c.where}`}</td>
                  <td className={`p-1 ${c.answered ? 'text-green-700' : 'text-red-600'}`}>{c.answered ? 'כן' : 'לא'}</td>
                  <td className="p-1">{secs(c.seconds)}</td>
                  <td className="p-1">{(c.recordings || []).map((u: string, k: number) => <a key={k} href={u} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline ml-2">▶ האזנה</a>)}</td>
                </tr>
              ))}</tbody>
            </table>
          ))}

          {tab === 'voice' && (
            <div className="space-y-3 text-sm">
              {(voice || []).length === 0 && purchaseMsgs.length === 0 && <p className="text-gray-500">לא נשלחו הודעות קוליות ללקוח</p>}
              {(voice || []).length > 0 && (
                <table className="w-full">
                  <thead className="text-gray-500"><tr><th className="text-right p-1">הודעה קבוצתית</th><th className="text-right p-1">נשלחה</th><th className="text-right p-1">לטלפון</th><th className="text-right p-1">מה הקיש</th></tr></thead>
                  <tbody>{(voice || []).map((v, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-1">{v.voice_campaigns?.title}{v.voice_campaigns?.is_test ? ' (בדיקה)' : ''}</td>
                      <td className="p-1">{formatStatusDate(v.voice_campaigns?.created_at)}</td>
                      <td className="p-1" dir="ltr">{v.phone}</td>
                      <td className={`p-1 ${v.answer ? 'text-blue-700 font-medium' : 'text-gray-400'}`}>{v.answer || 'לא הקיש'}{v.answeredAt ? ` · ${formatStatusDate(v.answeredAt)}` : ''}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {purchaseMsgs.length > 0 && (
                <div>
                  <p className="text-gray-500 mb-1">הודעות רכישה אוטומטיות:</p>
                  <ul className="space-y-0.5">{purchaseMsgs.map((o) => <li key={o.id}>{orderLabel(o)} — נשלחה {formatStatusDate(o.voice_notified_at)}</li>)}</ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
