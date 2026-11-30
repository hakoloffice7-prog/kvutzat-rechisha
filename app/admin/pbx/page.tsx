'use client'

// מבנה המרכזיה (מנהל בלבד): כל השלוחות והתפריטים בטכנוליין — קריאה בלבד, לא משנה כלום במרכזיה.
import { useEffect, useState } from 'react'
import { useIsAdmin } from '@/components/RoleProvider'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Loader2, RefreshCw } from 'lucide-react'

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

export default function PbxPage() {
  const isAdmin = useIsAdmin()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tree, setTree] = useState<Record<string, PbxNode> | null>(null)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/pbx/tree')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'שגיאה')
      setTree(json.tree)
    } catch (e: any) {
      setError(e?.message || 'שגיאה בקריאה מהמרכזיה')
    }
    setLoading(false)
  }
  useEffect(() => { if (isAdmin) load() }, [isAdmin])

  if (!isAdmin) return <p className="text-gray-500">המסך הזה זמין למנהלים בלבד.</p>
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">מבנה המרכזיה</h1>
          <p className="text-gray-500 mt-1">כל השלוחות והתפריטים בטכנוליין — לצפייה בלבד, לא משנה כלום במרכזיה</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4 ml-1" />} רענן
        </Button>
      </div>
      <Card>
        <CardContent className="p-4">
          {loading && !tree ? (
            <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-blue-600" /></div>
          ) : error ? (
            <p className="text-red-600">{error}</p>
          ) : tree ? (
            Object.values(tree).map((n) => <NodeRow key={n.id} node={n} depth={0} />)
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
