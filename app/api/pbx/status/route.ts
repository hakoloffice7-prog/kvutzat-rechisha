import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { readSipStatus } from '@/lib/integration/pbx'

export const dynamic = 'force-dynamic'

// אילו טלפונים במחשב (שלוחות SIP) מחוברים עכשיו — לכל משתמש מחובר
export async function GET() {
  const supabase = createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    const sip = await readSipStatus()
    return NextResponse.json({ ok: true, sip, dialExtension: process.env.PBX_AGENT_EXTENSION || '' })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'שגיאה' }, { status: 502 })
  }
}
