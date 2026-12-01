'use client'

// אילו טלפונים במחשב מחוברים עכשיו (מטכנוליין). אם השלוחה שממנה יוצא החיוג מהתוכנה לא מחוברת — אזהרה.
import { useEffect, useState } from 'react'
import { Phone } from 'lucide-react'

type Sip = { name: string; extension: string; online: boolean; enabled: boolean }

export function SipStatusBar() {
  const [sip, setSip] = useState<Sip[] | null>(null)
  const [dialExt, setDialExt] = useState('')
  useEffect(() => {
    fetch('/api/pbx/status').then((r) => r.json()).then((j) => { if (j?.ok) { setSip(j.sip); setDialExt(j.dialExtension || '') } }).catch(() => {})
  }, [])
  if (!sip || !sip.length) return null
  const dial = sip.find((s) => s.extension === dialExt)
  return (
    <div className="rounded-lg border bg-white px-4 py-2 text-sm flex flex-wrap items-center gap-3">
      <span className="flex items-center gap-1 text-gray-600"><Phone className="h-4 w-4" />טלפונים במחשב:</span>
      {sip.filter((s) => s.enabled).map((s) => (
        <span key={s.extension} className={`flex items-center gap-1 rounded-full px-2 py-0.5 ${s.online ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-500'}`}>
          <span className={`h-2 w-2 rounded-full ${s.online ? 'bg-green-500' : 'bg-gray-400'}`} />
          {s.name} ({s.extension}) {s.online ? 'מחובר' : 'לא מחובר'}
        </span>
      ))}
      {dial && !dial.online && (
        <span className="text-orange-700">⚠️ החיוג מהתוכנה מצלצל קודם לשלוחה {dial.extension} ({dial.name}), והיא לא מחוברת — החיוג לא יעבוד עד שהתוכנה במחשב שלה תיפתח.</span>
      )}
    </div>
  )
}
