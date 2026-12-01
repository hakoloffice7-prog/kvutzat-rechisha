'use client'

// שם הלקוח לפי מספר טלפון (טלפון ראשי או נוסף) — לשיחות, צינתוקים והודעות קוליות
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export function phoneKey(raw: string | null | undefined) {
  let d = (raw || '').replace(/\D/g, '')
  if (d.startsWith('972')) d = '0' + d.slice(3)
  if (d && !d.startsWith('0')) d = '0' + d
  return d
}

export type PhoneOwner = { id: string; name: string }

export function usePhoneNames() {
  const [map, setMap] = useState<Map<string, PhoneOwner>>(new Map())
  useEffect(() => {
    createClient().from('residents').select('id, name, phone, phone2').then(({ data }) => {
      const m = new Map<string, PhoneOwner>()
      for (const r of data || []) for (const p of [r.phone, r.phone2]) { const k = phoneKey(p); if (k.length >= 9 && !m.has(k)) m.set(k, { id: r.id, name: r.name }) }
      setMap(m)
    })
  }, [])
  return (phone: string | null | undefined) => map.get(phoneKey(phone)) || null
}
