'use client'

// שיחות שלא נענו היום (מטכנוליין, קריאה בלבד) — עם שם הלקוח אם מוכר, וכפתור "חייג בחזרה"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Loader2, PhoneMissed, RefreshCw } from 'lucide-react'
import { ClickToCallButton } from '@/components/ClickToCallButton'

type Missed = { phone: string; first: number; last: number; attempts: number; lastName: string; resident: { id: string; name: string } | null; handled: boolean }

const time = (t: number) => new Date(t * 1000).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

export function MissedCallsPanel() {
  const [rows, setRows] = useState<Missed[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showHandled, setShowHandled] = useState(false)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/pbx/missed')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'שגיאה')
      setRows(json.missed)
    } catch (e: any) {
      setError('לא הצלחנו לקרוא את השיחות מהמרכזיה')
    }
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const open = (rows || []).filter((r) => !r.handled)
  const handled = (rows || []).filter((r) => r.handled)
  const list = showHandled ? [...open, ...handled] : open

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-lg flex items-center gap-2">
          <PhoneMissed className="h-5 w-5 text-red-500" />שיחות שלא נענו היום
          {rows && <span className="rounded-full bg-red-100 text-red-700 text-xs px-2 py-0.5">{open.length}</span>}
        </CardTitle>
        <button onClick={load} className="text-gray-400 hover:text-gray-700" title="רענן">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </button>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-gray-500">{error}</p>
        ) : !rows ? null : list.length === 0 ? (
          <p className="text-sm text-gray-500">{handled.length ? 'חזרו לכל מי שלא נענה היום 👍' : 'אין שיחות שלא נענו היום'}</p>
        ) : (
          <ul className="divide-y">
            {list.map((r) => (
              <li key={r.phone} className={`flex items-center justify-between gap-3 py-2 ${r.handled ? 'opacity-50' : ''}`}>
                <div className="min-w-0">
                  <div className="font-medium">
                    {r.resident ? <Link href={`/residents/${r.resident.id}`} className="hover:text-blue-600">{r.resident.name}</Link> : <span className="text-gray-500">לקוח לא מוכר</span>}
                    <span className="text-sm text-gray-500 mr-2" dir="ltr">{r.phone}</span>
                  </div>
                  <div className="text-xs text-gray-500">
                    {time(r.last)}{r.attempts > 1 ? ` · התקשר ${r.attempts} פעמים` : ''}{r.lastName ? ` · ${r.lastName}` : ''}{r.handled ? ' · כבר דיברו איתו' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1 text-sm text-blue-700 shrink-0">
                  <ClickToCallButton phone={r.phone} name={r.resident?.name} className="p-1.5 rounded-md hover:bg-blue-50" iconClassName="h-4 w-4" />
                  חייג בחזרה
                </div>
              </li>
            ))}
          </ul>
        )}
        {handled.length > 0 && (
          <button onClick={() => setShowHandled((v) => !v)} className="text-xs text-blue-600 hover:underline mt-2">
            {showHandled ? 'הסתר את מי שכבר דיברו איתו' : `הצג גם את מי שכבר דיברו איתו (${handled.length})`}
          </button>
        )}
      </CardContent>
    </Card>
  )
}
