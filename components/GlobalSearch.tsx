'use client'

// חיפוש אחד בכל מסך: שם, טלפון או מספר הזמנה → ישר לתיק הלקוח או להזמנה
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Search, Loader2, User, ShoppingCart } from 'lucide-react'

type Hit = { kind: 'resident' | 'order'; id: string; title: string; sub: string; href: string }

export function GlobalSearch({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const seq = useRef(0)

  useEffect(() => {
    function onDown(e: MouseEvent) { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits([]); return }
    const my = ++seq.current
    const t = setTimeout(async () => {
      setLoading(true)
      const supabase = createClient()
      const digits = term.replace(/\D/g, '')
      const isPhone = digits.length >= 4 && digits.length === term.replace(/[\s-]/g, '').length
      const isOrderNo = /^\d{1,6}$/.test(term)
      const safe = term.replace(/[%,()]/g, ' ')
      const residentQuery = supabase.from('residents').select('id, name, phone, address, projects(name)').limit(8)
      const residentsReq = isPhone
        ? residentQuery.or(`phone.ilike.%${digits}%,phone2.ilike.%${digits}%`)
        : residentQuery.or(`name.ilike.%${safe}%,address.ilike.%${safe}%`)
      const ordersReq = isOrderNo
        ? supabase.from('orders').select('id, order_number, residents(name), categories(name)').eq('order_number', Number(term)).limit(3)
        : Promise.resolve({ data: [] as any[] })
      const [{ data: rs }, { data: os }] = await Promise.all([residentsReq, ordersReq])
      if (my !== seq.current) return
      const list: Hit[] = [
        ...((os || []) as any[]).map((o) => ({ kind: 'order' as const, id: o.id, title: `הזמנה ${o.order_number}`, sub: [o.residents?.name, o.categories?.name].filter(Boolean).join(' · '), href: `/orders/${o.id}` })),
        ...((rs || []) as any[]).map((r) => ({ kind: 'resident' as const, id: r.id, title: r.name, sub: [r.phone, r.address, r.projects?.name].filter(Boolean).join(' · '), href: `/residents/${r.id}` })),
      ]
      setHits(list)
      setActive(0)
      setOpen(true)
      setLoading(false)
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  function go(h: Hit) {
    setOpen(false)
    setQ('')
    onNavigate?.()
    router.push(h.href)
  }

  return (
    <div ref={boxRef} className="relative w-full md:w-64">
      <div className="flex items-center gap-2 rounded-lg bg-white/15 px-3 py-1.5 text-white focus-within:bg-white focus-within:text-gray-900">
        {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" /> : <Search className="h-4 w-4 shrink-0 opacity-80" />}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => hits.length && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
            else if (e.key === 'Enter' && hits[active]) go(hits[active])
            else if (e.key === 'Escape') setOpen(false)
          }}
          placeholder="חיפוש: שם, טלפון או מספר הזמנה"
          className="w-full bg-transparent text-sm outline-none placeholder:text-blue-100 focus:placeholder:text-gray-400"
        />
      </div>
      {open && q.trim().length >= 2 && (
        <div className="absolute z-50 mt-1 w-full md:w-96 rounded-lg border bg-white shadow-lg py-1 text-gray-800">
          {hits.length === 0 ? (
            <p className="px-3 py-2 text-sm text-gray-500">{loading ? 'מחפש...' : 'לא נמצא'}</p>
          ) : hits.map((h, i) => (
            <button key={`${h.kind}-${h.id}`} onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)} onMouseEnter={() => setActive(i)}
              className={`w-full text-right px-3 py-2 flex items-start gap-2 ${i === active ? 'bg-blue-50' : ''}`}>
              {h.kind === 'order' ? <ShoppingCart className="h-4 w-4 mt-0.5 text-blue-600 shrink-0" /> : <User className="h-4 w-4 mt-0.5 text-gray-500 shrink-0" />}
              <span className="min-w-0">
                <span className="block text-sm font-medium truncate">{h.title}</span>
                {h.sub && <span className="block text-xs text-gray-500 truncate">{h.sub}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
