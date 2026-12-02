'use client'

// הקפצת "שיחה נכנסת" בזמן אמת (Supabase Realtime): מי מתקשר, ולחיצה פותחת את תיק הלקוח
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { PhoneIncoming, X } from 'lucide-react'

type Call = { call_id: string; phone: string | null; target: string | null; status: string; resident_id: string | null; resident_name: string | null; started_at: string }

export function IncomingCallPopup() {
  const [calls, setCalls] = useState<Call[]>([])
  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel('incoming-calls')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incoming_calls' }, (payload: any) => {
        const row = payload.new as Call
        if (!row?.call_id) return
        setCalls((prev) => {
          const rest = prev.filter((c) => c.call_id !== row.call_id)
          // שיחה שהסתיימה — יורדת מהמסך אחרי כמה שניות
          if (row.status === 'ended' || row.status === 'missed') {
            setTimeout(() => setCalls((p) => p.filter((c) => c.call_id !== row.call_id)), 8000)
          }
          return [row, ...rest].slice(0, 3)
        })
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [])

  if (!calls.length) return null
  return (
    <div className="fixed bottom-4 left-4 z-50 space-y-2 w-80">
      {calls.map((c) => (
        <div key={c.call_id} className={`rounded-lg shadow-lg border p-3 bg-white ${c.status === 'ringing' ? 'border-green-400' : 'border-gray-200'}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <PhoneIncoming className={`h-5 w-5 ${c.status === 'ringing' ? 'text-green-600 animate-pulse' : 'text-gray-400'}`} />
              <div>
                <p className="text-xs text-gray-500">
                  {c.status === 'ringing' ? 'שיחה נכנסת' : c.status === 'answered' ? 'בשיחה' : c.status === 'missed' ? 'שיחה שלא נענתה' : 'השיחה הסתיימה'}
                  {c.target ? ` · ${c.target}` : ''}
                </p>
                {c.resident_id ? (
                  <Link href={`/residents/${c.resident_id}`} className="font-semibold text-blue-700 hover:underline">{c.resident_name}</Link>
                ) : (
                  <p className="font-semibold">לקוח לא מוכר</p>
                )}
                <p className="text-sm text-gray-500" dir="ltr">{c.phone}</p>
              </div>
            </div>
            <button onClick={() => setCalls((p) => p.filter((x) => x.call_id !== c.call_id))} className="text-gray-400 hover:text-gray-700"><X className="h-4 w-4" /></button>
          </div>
          {c.resident_id ? (
            <Link href={`/residents/${c.resident_id}`} className="mt-2 block text-center text-sm rounded-md bg-blue-600 text-white py-1.5 hover:bg-blue-700">פתח תיק לקוח</Link>
          ) : (
            <Link href={`/residents?search=${encodeURIComponent(c.phone || '')}`} className="mt-2 block text-center text-sm rounded-md border border-blue-300 text-blue-700 py-1.5 hover:bg-blue-50">חפש / הוסף דייר</Link>
          )}
        </div>
      ))}
    </div>
  )
}
