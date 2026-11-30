import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readExtensionTree } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// מנהל בלבד: קורא את מבנה השלוחות מהמרכזיה (קריאה בלבד) ושומר תמונת מצב
export async function GET() {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  try {
    const tree = await readExtensionTree()
    await createAdminClient().from('pbx_tree_snapshots').insert({ data: tree })
    return NextResponse.json({ ok: true, tree })
  } catch (e: any) {
    console.error('pbx tree failed', e?.message)
    return NextResponse.json({ error: e?.message || 'שגיאה בקריאה מהמרכזיה' }, { status: 502 })
  }
}
