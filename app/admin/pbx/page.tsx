'use client'

// מבנה המרכזיה (מנהל בלבד): כל השלוחות והתפריטים בטכנוליין — קריאה בלבד, לא משנה כלום במרכזיה.
import { useEffect, useState } from 'react'
import { useIsAdmin } from '@/components/RoleProvider'
import Link from 'next/link'
import { usePhoneNames } from '@/lib/usePhoneNames'
import { CopyButton } from '@/components/CopyButton'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Loader2, RefreshCw, FileSpreadsheet, Printer } from 'lucide-react'

type PbxNode = { id: string; name?: string; extension?: string; type?: string; children?: Record<string, PbxNode>; settings?: unknown }

function NodeRow({ node, depth }: { node: PbxNode; depth: number }) {
  const [open, setOpen] = useState(false)
  const kids = Object.values(node.children || {})
  return (
    <div style={{ marginRight: depth * 20 }} className="border-r-2 border-gray-200 pr-3 my-1">
      <div className="flex items-center gap-2 text-sm">
        {node.extension ? <span className="rounded bg-blue-100 text-blue-800 px-1.5 font-mono">{node.extension}</span> : <span className="text-gray-400">—</span>}
        <span className="font-medium">{node.name || '(ללא שם)'}</span>
        <span className="text-xs text-gray-500">{node.type}</span>
        <span className="text-xs text-gray-400">#{node.id}</span>
        {node.settings != null && (
          <button onClick={() => setOpen((v) => !v)} className="text-xs text-blue-600 hover:underline">{open ? 'הסתר הגדרות' : 'הגדרות'}</button>
        )}
      </div>
      {open && <pre dir="ltr" className="text-[11px] bg-gray-50 rounded p-2 mt-1 overflow-x-auto max-h-64">{JSON.stringify(node.settings, null, 2)}</pre>}
      {kids.map((k) => <NodeRow key={k.id} node={k} depth={depth + 1} />)}
    </div>
  )
}

type Tab = 'tree' | 'numbers' | 'inbound' | 'outbound' | 'campaigns'
// לשונית "מבנה השלוחות" הוסרה מהתצוגה לבקשת המשתמש (לא שימושית); הקוד נשאר
const TABS: { key: Tab; label: string }[] = [
  { key: 'inbound', label: 'שיחות נכנסות' },
  { key: 'outbound', label: 'שיחות יוצאות' },
  { key: 'campaigns', label: 'צינתוקים והודעות קוליות' },
]
const CALL_STATUS: Record<string, string> = {
  answered: 'ענה', ANSWER: 'ענה', noAnswer: 'לא ענה', NOANSWER: 'לא ענה', 'NO ANSWER': 'לא ענה',
  busy: 'תפוס', BUSY: 'תפוס', failed: 'נכשל', FAILED: 'נכשל', CONGESTION: 'עומס ברשת', CANCEL: 'בוטל', rejected: 'דחה', CHANUNAVAIL: 'לא זמין',
}
const CAMPAIGN_STATUS: Record<string, string> = { active: 'פעיל', hold: 'מושהה', ended: 'הסתיים', stoped: 'נעצר' }
const dayKey = (d: Date) => d.toLocaleDateString('en-CA')
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return dayKey(d) }
const unixTime = (t: number) => t ? new Date(t * 1000).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
const secs = (n: number) => n ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : '0:00'
const th = 'text-right p-2 font-medium'
const td = 'p-2'

export default function PbxPage() {
  const isAdmin = useIsAdmin()
  const [tab, setTab] = useState<Tab>('inbound')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tree, setTree] = useState<Record<string, PbxNode> | null>(null)
  const [data, setData] = useState<any>(null)
  const [from, setFrom] = useState(daysAgo(3))
  const [to, setTo] = useState(dayKey(new Date()))
  const [report, setReport] = useState<{ id: string; title: string; data: any } | null>(null)
  // שם הלקוח לכל מספר שמופיע במערכת
  const ownerOf = usePhoneNames()
  // כתובת "שלוחת סטטוס הזמנה" להדבקה בשלוחת API בטכנוליין
  const [statusUrl, setStatusUrl] = useState('')
  useEffect(() => { fetch('/api/pbx/status-line-url').then((r) => r.json()).then((j) => j?.ok && setStatusUrl(j.url)).catch(() => {}) }, [])
  const nameOf = (phone: string | null | undefined, fallback?: string) => ownerOf(phone)?.name || fallback || ''
  const Who = ({ phone, fallback }: { phone: string | null | undefined; fallback?: string }) => {
    const o = ownerOf(phone)
    return (
      <span>
        {o ? <Link href={`/residents/${o.id}`} className="font-medium hover:text-blue-600 ml-2">{o.name}</Link> : fallback ? <span className="ml-2">{fallback}</span> : null}
        <span className="text-gray-500" dir="ltr">{phone || 'חסוי'}</span>
      </span>
    )
  }

  async function fetchJson(url: string) {
    const res = await fetch(url)
    const json = await res.json()
    if (!res.ok) throw new Error(json.error || 'שגיאה')
    return json
  }

  async function load(t: Tab = tab) {
    setLoading(true)
    setError('')
    setReport(null)
    try {
      if (t === 'tree') setTree((await fetchJson('/api/pbx/tree')).tree)
      else setData((await fetchJson(`/api/pbx/read?kind=${t}&from=${from}&to=${to}`)).data)
    } catch (e: any) {
      setError(e?.message || 'שגיאה בקריאה מהמרכזיה')
    }
    setLoading(false)
  }
  async function openReport(c: any) {
    setLoading(true)
    setError('')
    try {
      setReport({ id: String(c.id), title: c.title || `קמפיין ${c.id}`, data: (await fetchJson(`/api/pbx/read?kind=campaignReport&id=${c.id}`)).data })
    } catch (e: any) {
      setError(e?.message || 'שגיאה בקריאת הדוח')
    }
    setLoading(false)
  }
  function switchTab(t: Tab) {
    setTab(t)
    setData(null)
    if (t === 'campaigns') setFrom(daysAgo(30))
    else if (t === 'inbound' || t === 'outbound') setFrom(daysAgo(3))
  }
  useEffect(() => { if (isAdmin) load(tab) }, [isAdmin, tab])

  // ייצוא של מה שמוצג עכשיו (שיחות נכנסות / יוצאות / קמפיינים / דוח קמפיין / מספרים) — לאקסל או להדפסה/PDF
  function exportTable(): { title: string; headers: string[]; rows: (string | number)[][] } | null {
    const list: any[] = tab === 'campaigns' ? (Array.isArray(data) ? data : []) : (data?.calls || data?.numbers || [])
    const range = `${from}–${to}`
    if (report) return {
      title: `דוח קמפיין ${report.title}`,
      headers: ['טלפון', 'שם', 'מצב', 'הקיש', 'משך', 'ניסיונות', 'שעה', 'סיבת ניתוק'],
      rows: (report.data?.calls || []).map((c: any) => [c.phone, nameOf(c.phone, c.name), CALL_STATUS[c.status] || c.status, c.digits || '', c.duration, c.retries, c.lastCall, c.q850Text]),
    }
    if (tab === 'inbound') return {
      title: `שיחות נכנסות ${range}`,
      headers: ['מתי', 'שם', 'מי התקשר', 'משך', 'נכנס ל', 'הגיע עד', 'מי ענה'],
      rows: list.map((c) => [unixTime(c.start), nameOf(c.phone), c.phone || 'חסוי', secs(c.seconds), c.entryName, c.lastName, (c.recordings || []).map((r: any) => r.answerPhone).filter(Boolean).join(', ')]),
    }
    if (tab === 'outbound') return {
      title: `שיחות יוצאות ${range}`,
      headers: ['מתי', 'מקור', 'שם', 'חויג אל', 'מצב', 'צלצול (שניות)', 'שיחה'],
      rows: list.map((c) => [unixTime(c.time), c.source === 'campaign' ? 'קמפיין' : `שלוחה ${c.extension || ''}`, nameOf(c.target, c.targetName), c.target, c.answered ? 'ענה' : (CALL_STATUS[c.status] || c.status), c.ringSeconds, secs(c.talkSeconds)]),
    }
    if (tab === 'campaigns') return {
      title: `צינתוקים והודעות קוליות ${range}`,
      headers: ['כותרת', 'מצב', 'התחיל', 'נמענים', 'חויגו', 'ענו', 'ממתינים לניסיון חוזר', 'עלות'],
      rows: list.map((c) => [c.title, CAMPAIGN_STATUS[c.active] || c.active, c.start_time, c.total_phones, c.total_sent, c.answerd_calls, c.retries_list, c.billing]),
    }
    if (tab === 'numbers') return {
      title: 'מספרים',
      headers: ['מספר', 'ראשי', 'תווית', 'לאן מגיע'],
      rows: list.map((n) => [n.number, n.isPrimary ? 'כן' : '', n.label, n.routesTo === 'root' ? 'תפריט ראשי' : n.extName]),
    }
    return null
  }
  async function toExcel() {
    const t = exportTable()
    if (!t || !t.rows.length) return
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.aoa_to_sheet([t.headers, ...t.rows])
    const wb = XLSX.utils.book_new()
    wb.Workbook = { Views: [{ RTL: true }] }
    XLSX.utils.book_append_sheet(wb, ws, 'דוח')
    XLSX.writeFile(wb, `${t.title.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`)
  }
  function toPrint() {
    const t = exportTable()
    if (!t || !t.rows.length) return
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch] as string))
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>${esc(t.title)}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;margin:16px}h1{font-size:18px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 6px;text-align:right}th{background:#f3f4f6}</style></head>
<body><h1>${esc(t.title)}</h1><table><thead><tr>${t.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`)
    w.document.close()
  }
  const canExport = !!(report ? (report.data?.calls || []).length : (tab === 'campaigns' ? (Array.isArray(data) && data.length) : (data?.calls?.length || data?.numbers?.length)))

  if (!isAdmin) return <p className="text-gray-500">המסך הזה זמין למנהלים בלבד.</p>

  const rows: any[] = tab === 'campaigns' ? (Array.isArray(data) ? data : []) : (data?.calls || data?.numbers || [])

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">מבנה המרכזיה</h1>
          <p className="text-gray-500 mt-1">המרכזיה בטכנוליין — לצפייה בלבד, לא משנה כלום במרכזיה</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={toExcel} disabled={!canExport} title="הורדת מה שמוצג לאקסל">
            <FileSpreadsheet className="h-4 w-4 ml-1" /> אקסל
          </Button>
          <Button variant="outline" onClick={toPrint} disabled={!canExport} title="הדפסה או שמירה כ-PDF">
            <Printer className="h-4 w-4 ml-1" /> PDF / הדפסה
          </Button>
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4 ml-1" />} רענן
          </Button>
        </div>
      </div>

      {statusUrl && (
        <Card>
          <CardContent className="p-4 space-y-2 text-sm">
            <p className="font-semibold">שלוחת "סטטוס הזמנה" — הכתובת להדבקה בטכנוליין</p>
            <p className="text-gray-500">בניהול שלוחות: יוצרים תת-שלוחה בתפריט הראשי מסוג <b>API</b>, ומדביקים בה את הכתובת הזו. הכתובת סודית — לא לשתף.</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded bg-gray-100 px-2 py-1 text-xs break-all" dir="ltr">{statusUrl}</code>
              <CopyButton value={statusUrl} title="העתק כתובת" className="p-2" />
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => switchTab(t.key)}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === t.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {(tab === 'inbound' || tab === 'outbound' || tab === 'campaigns') && (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="text-xs text-gray-500">מתאריך<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="block border rounded-md px-2 py-1.5" dir="ltr" /></label>
          <label className="text-xs text-gray-500">עד תאריך<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="block border rounded-md px-2 py-1.5" dir="ltr" /></label>
          <Button size="sm" onClick={() => load()} disabled={loading}>הצג</Button>
          {tab !== 'campaigns' && <span className="text-xs text-gray-400">עד 100 שיחות, טווח של עד 62 ימים</span>}
        </div>
      )}

      <Card>
        <CardContent className="p-4 overflow-x-auto">
          {loading && !tree && !data && !report ? (
            <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-blue-600" /></div>
          ) : error ? (
            <p className="text-red-600">{error}</p>
          ) : tab === 'tree' ? (
            tree ? Object.values(tree).map((n) => <NodeRow key={n.id} node={n} depth={0} />) : null
          ) : report ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{report.title}</h2>
                <Button variant="outline" size="sm" onClick={() => setReport(null)}>חזרה לרשימה</Button>
              </div>
              <p className="text-sm text-gray-600">
                נמענים: {report.data?.campaign?.recipients} · ענו: {report.data?.campaign?.answeredCalls} · עלות: {report.data?.campaign?.billing}
              </p>
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600"><tr><th className={th}>טלפון</th><th className={th}>שם</th><th className={th}>מצב</th><th className={th}>הקיש</th><th className={th}>משך</th><th className={th}>ניסיונות</th><th className={th}>שעה</th><th className={th}>סיבת ניתוק</th></tr></thead>
                <tbody>
                  {(report.data?.calls || []).map((c: any, i: number) => (
                    <tr key={i} className="border-b">
                      <td className={td}><span dir="ltr">{c.phone}</span></td><td className={td}>{ownerOf(c.phone) ? <Link href={`/residents/${ownerOf(c.phone)!.id}`} className="font-medium hover:text-blue-600">{ownerOf(c.phone)!.name}</Link> : c.name}</td>
                      <td className={td}>{CALL_STATUS[c.status] || c.status}</td>
                      <td className={`${td} font-semibold`}>{c.digits || '—'}</td>
                      <td className={td}>{c.duration}</td><td className={td}>{c.retries}</td><td className={td}>{c.lastCall}</td><td className={`${td} text-xs text-gray-500`}>{c.q850Text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : rows.length === 0 ? (
            <p className="text-gray-500 text-center py-8">{data ? 'אין נתונים בטווח הזה' : ''}</p>
          ) : tab === 'numbers' ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600"><tr><th className={th}>מספר</th><th className={th}>ראשי</th><th className={th}>תווית</th><th className={th}>לאן מגיע</th></tr></thead>
              <tbody>{rows.map((n: any) => (
                <tr key={n.number} className="border-b">
                  <td className={td} dir="ltr">{n.number}</td><td className={td}>{n.isPrimary ? '✓' : ''}</td><td className={td}>{n.label}</td>
                  <td className={td}>{n.routesTo === 'root' ? 'תפריט ראשי' : n.routesTo === 'extension' ? `${n.extName} (${n.path})` : 'יעד חסר — נכנס לתפריט הראשי'}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : tab === 'inbound' ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600"><tr><th className={th}>מתי</th><th className={th}>מי התקשר</th><th className={th}>משך</th><th className={th}>נכנס ל</th><th className={th}>הגיע עד</th><th className={th}>מי ענה</th><th className={th}>הקלטה</th></tr></thead>
              <tbody>{rows.map((c: any) => (
                <tr key={c.callId} className="border-b">
                  <td className={td}>{unixTime(c.start)}</td><td className={td}><Who phone={c.phone} /></td><td className={td}>{secs(c.seconds)}</td>
                  <td className={td}>{c.entryName}</td><td className={td}>{c.lastName}</td>
                  <td className={td}>{(c.recordings || []).map((r: any) => r.answerPhone).filter(Boolean).join(', ') || '—'}</td>
                  <td className={td}>{(c.recordings || []).map((r: any) => <a key={r.recId} href={r.recUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline ml-2">▶ האזנה</a>)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : tab === 'outbound' ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600"><tr><th className={th}>מתי</th><th className={th}>מקור</th><th className={th}>חויג אל</th><th className={th}>מצב</th><th className={th}>צלצול</th><th className={th}>שיחה</th><th className={th}>הקלטה</th></tr></thead>
              <tbody>{rows.map((c: any, i: number) => (
                <tr key={`${c.callId}-${i}`} className="border-b">
                  <td className={td}>{unixTime(c.time)}</td><td className={td}>{c.source === 'campaign' ? 'קמפיין' : `שלוחה ${c.extension || ''}`}</td>
                  <td className={td}><Who phone={c.target} fallback={c.targetName} /></td>
                  <td className={td}>{c.answered ? 'ענה' : (CALL_STATUS[c.status] || c.status)}</td>
                  <td className={td}>{c.ringSeconds}ש׳</td><td className={td}>{secs(c.talkSeconds)}</td>
                  <td className={td}>{(c.recordings || []).map((r: any) => <a key={r.recId} href={r.recUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline ml-2">▶ האזנה</a>)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600"><tr><th className={th}>כותרת</th><th className={th}>מצב</th><th className={th}>התחיל</th><th className={th}>נמענים</th><th className={th}>חויגו</th><th className={th}>ענו</th><th className={th}>ממתינים לניסיון חוזר</th><th className={th}>עלות</th><th className={th}></th></tr></thead>
              <tbody>{rows.map((c: any) => (
                <tr key={c.id} className="border-b hover:bg-gray-50">
                  <td className={td}>{c.title}</td><td className={td}>{CAMPAIGN_STATUS[c.active] || c.active}</td><td className={td}>{c.start_time}</td>
                  <td className={td}>{c.total_phones}</td><td className={td}>{c.total_sent}</td><td className={td}>{c.answerd_calls}</td><td className={td}>{c.retries_list}</td>
                  <td className={td}>{c.billing}</td>
                  <td className={td}><button onClick={() => openReport(c)} className="text-blue-600 hover:underline">דוח מלא</button></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
