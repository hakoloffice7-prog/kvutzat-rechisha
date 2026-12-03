import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

// מנהל בלבד: הכתובת להדבקה בשלוחת ה-API בטכנוליין (כוללת את הטוקן הסודי)
export async function GET(request: Request) {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const token = process.env.STATUS_LINE_TOKEN
  if (!token) return NextResponse.json({ error: 'STATUS_LINE_TOKEN לא מוגדר' }, { status: 500 })
  return NextResponse.json({ ok: true, url: `${new URL(request.url).origin}/api/pbx/status-line?k=${token}` })
}
