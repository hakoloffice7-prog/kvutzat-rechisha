'use client'

// הערות — הודעות פנימיות ולוח מודעות של החברה. כולם רואים וכולם יכולים לפרסם;
// מחיקה והצמדה — מי שכתב את ההודעה או מנהל.
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useDisplayName, useIsAdmin } from '@/components/RoleProvider'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Loader2, Pin, PinOff, Trash2 } from 'lucide-react'
import { formatStatusDate } from '@/lib/utils'

type Note = { id: string; body: string; author_id: string | null; author_name: string | null; pinned: boolean; created_at: string }

export default function NotesPage() {
  const supabase = createClient()
  const isAdmin = useIsAdmin()
  const myName = useDisplayName()
  const [notes, setNotes] = useState<Note[]>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    const { data } = await supabase
      .from('internal_notes')
      .select('*')
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
    setNotes((data as Note[]) || [])
    setLoading(false)
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id || null))
    load()
  }, [])

  async function publish() {
    if (!text.trim()) return
    setSaving(true)
    setError('')
    const { error } = await supabase.from('internal_notes').insert({ body: text.trim(), author_name: myName || null })
    if (error) setError('הפרסום נכשל, נסו שוב')
    else setText('')
    setSaving(false)
    load()
  }

  async function togglePin(n: Note) {
    await supabase.from('internal_notes').update({ pinned: !n.pinned }).eq('id', n.id)
    load()
  }

  async function remove(n: Note) {
    if (!confirm('למחוק את ההודעה?')) return
    await supabase.from('internal_notes').delete().eq('id', n.id)
    load()
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">הערות</h1>
        <p className="text-gray-500 mt-1">הודעות פנימיות ולוח מודעות — כל העובדים רואים</p>
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="כתבו הודעה לכולם..."
            rows={3}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="flex items-center justify-between">
            {error ? <p className="text-sm text-red-600">{error}</p> : <span />}
            <Button onClick={publish} disabled={saving || !text.trim()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'פרסם'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-blue-600" /></div>
      ) : notes.length === 0 ? (
        <p className="text-center text-gray-500 py-12">אין עדיין הודעות</p>
      ) : (
        <div className="space-y-3">
          {notes.map((n) => {
            const canEdit = isAdmin || (userId && n.author_id === userId)
            return (
              <Card key={n.id} className={n.pinned ? 'border-amber-300 bg-amber-50' : ''}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="whitespace-pre-wrap text-gray-800 flex-1">{n.body}</p>
                    {canEdit && (
                      <div className="flex gap-1 shrink-0">
                        <button onClick={() => togglePin(n)} title={n.pinned ? 'בטל הצמדה' : 'הצמד למעלה'} className="p-1 text-gray-400 hover:text-amber-600">
                          {n.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                        </button>
                        <button onClick={() => remove(n)} title="מחק" className="p-1 text-gray-400 hover:text-red-600">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-gray-400 mt-2">
                    {n.pinned && <span className="text-amber-700 font-medium">📌 מוצמד · </span>}
                    {n.author_name || 'לא ידוע'} · {formatStatusDate(n.created_at)} {time(n.created_at)}
                  </p>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
