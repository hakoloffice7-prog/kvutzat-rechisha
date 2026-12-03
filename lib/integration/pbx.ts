// שרת-בלבד: אינטגרציה עם מרכזיית Technoline (api.tlivr.com).
// כל הקריאות מחזירות HTTP 200 גם בשגיאה - הסטטוס האמיתי בשדה status בגוף התשובה.

function apiKey() {
  const key = process.env.PBX_API_KEY
  if (!key) throw new Error('PBX_API_KEY לא מוגדר')
  return key
}

// campaignRun דורש IP מאושר; התמיכה אישרה את מספר המערכת שלנו באופן גורף (אין צורך ב-IP קבוע)
function baseUrl(file: 'ivrFilesApi.php' | 'campaignApi.php') {
  const base = (process.env.PBX_API_BASE_URL || 'https://api.tlivr.com').replace(/\/+$/, '')
  return `${base}/${file}`
}

type PbxResponse = { status?: string; errorCode?: number | string; note?: string; [k: string]: unknown }

async function call(file: 'ivrFilesApi.php' | 'campaignApi.php', body: Record<string, unknown>): Promise<PbxResponse> {
  const res = await fetch(baseUrl(file), {
    method: 'POST',
    // התמיכה ממליצה על הכותרת X-Api-Key; גם בגוף, כי התיעוד מגדיר את apiKey כפרמטר חובה
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey() },
    body: JSON.stringify({ ...body, apiKey: apiKey() }),
    signal: AbortSignal.timeout(15000),
  })
  const json = (await res.json().catch(() => null)) as PbxResponse | null
  if (!json) throw new Error(`המרכזיה החזירה תשובה לא קריאית (HTTP ${res.status})`)
  if (String(json.status).toLowerCase() !== 'ok') {
    throw new Error(`${json.note || 'שגיאה מהמרכזיה'} (קוד ${json.errorCode ?? '?'})`)
  }
  return json
}

// מספר ישראלי בלבד; המרכזיה מנרמלת פורמטים, אנחנו רק מנקים תווים ובודקים שזה נראה כמו טלפון
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('972')) d = '0' + d.slice(3)
  return /^0\d{8,9}$/.test(d) ? d : null
}

// Click2call: המרכזיה מצלצלת קודם לשלוחת הסוכן ואז מחברת ללקוח.
export async function clickToCall(target: string, targetName?: string, extension?: string) {
  const ext = extension || process.env.PBX_AGENT_EXTENSION
  if (!ext) throw new Error('PBX_AGENT_EXTENSION לא מוגדר')
  const json = await call('ivrFilesApi.php', {
    action: 'click2call',
    extension: ext,
    target,
    ...(targetName ? { targetName } : {}),
    ...(process.env.PBX_CALLER_ID ? { callerId: process.env.PBX_CALLER_ID } : {}),
  })
  return { callId: json.callId as string | undefined }
}

// הודעה קולית (TTS) ללקוח בודד - קמפיין עם נמען אחד.
export async function sendVoiceMessage(phone: string, text: string, ref: string) {
  const json = await call('campaignApi.php', {
    action: 'campaignRun',
    phones: [phone],
    audioText: text,
    title: `הזמנה ${ref}`.slice(0, 50),
    externalID: ref.slice(0, 50),
    dialRetries: 2,
    betweenRetries: 20,
    reasonableHours: 'yes', // לא מחייג בין 23:00 ל-08:00
  })
  return { campaignId: json.campaignId as string | undefined }
}

// ---------- קריאה בלבד: מבנה השלוחות של המרכזיה (למסך "מבנה המרכזיה") ----------
// foldersList / folderSettings מחזירים JSON בלי שדה status, לכן לא דרך call()
// לפי התיעוד: קריאות הן GET עם הפרמטרים בכתובת (כולל apiKey)
async function readIvr(params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams({ ...params, apiKey: apiKey() })
  const res = await fetch(`${baseUrl('ivrFilesApi.php')}?${qs}`, {
    method: 'GET',
    headers: { 'X-Api-Key': apiKey() },
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  if (!json) throw new Error(`המרכזיה החזירה תשובה לא קריאית (HTTP ${res.status})`)
  if (String(json.status || '').toUpperCase() === 'ERROR') throw new Error(`${json.note || 'שגיאה מהמרכזיה'} (קוד ${json.errorCode ?? '?'})`)
  return json
}

type PbxNode = { id: string; name?: string; extension?: string; type?: string; children?: Record<string, PbxNode>; settings?: unknown }

// כל העץ + ההגדרות של כל שלוחה (בלי סיסמאות/אבטחה)
export async function readExtensionTree() {
  const tree = (await readIvr({ action: 'foldersList' })) as Record<string, PbxNode>
  const nodes: PbxNode[] = []
  const walk = (m?: Record<string, PbxNode>) => { for (const n of Object.values(m || {})) { if (n && typeof n === 'object' && n.id) { nodes.push(n); walk(n.children) } } }
  walk(tree)
  for (let i = 0; i < nodes.length; i += 5) {
    await Promise.all(nodes.slice(i, i + 5).map(async (n) => {
      try {
        const s = await readIvr({ action: 'folderSettings', extensionId: n.id })
        const st = s?.settings
        // בלי סיסמאות / קודי כניסה
        n.settings = st && typeof st === 'object'
          ? Object.fromEntries(Object.entries(st).filter(([k]) => !/pass|pin|password|secret|token/i.test(k)))
          : st ?? null
      } catch (e: any) {
        n.settings = { error: e?.message || 'failed' }
      }
    }))
  }
  return tree
}

// ---------- קריאה בלבד: מספרים, היסטוריית שיחות, קמפיינים ----------
export async function readNumbers() {
  return readIvr({ action: 'numbersList' })
}
export async function readCallHistory(from: string, to: string, phone?: string) {
  return readIvr({ action: 'callHistory', from, to, limit: '100', ...(phone ? { phone } : {}) })
}
export async function readOutboundCalls(from: string, to: string, phone?: string) {
  return readIvr({ action: 'outboundCalls', from, to, limit: '100', ...(phone ? { phone } : {}) })
}
async function readCampaignApi(body: Record<string, unknown>): Promise<any> {
  const res = await fetch(baseUrl('campaignApi.php'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey() },
    body: JSON.stringify({ ...body, apiKey: apiKey() }),
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  if (json == null) throw new Error(`המרכזיה החזירה תשובה לא קריאית (HTTP ${res.status})`)
  if (!Array.isArray(json) && String(json.status || '').toUpperCase() === 'ERROR') throw new Error(`${json.note || 'שגיאה מהמרכזיה'} (קוד ${json.errorCode ?? '?'})`)
  return json
}
// בתיעוד סדר התאריכים לא חד-משמעי (fromDate = היום כברירת מחדל, toDate = 30 יום אחורה),
// ובחשבון שלנו הסדר הרגיל החזיר שגיאת שרת — לכן מנסים כמה צורות עד שאחת עובדת
export async function readCampaigns(fromDate: string, toDate: string) {
  const attempts: Record<string, unknown>[] = [
    { fromDate: toDate, toDate: fromDate },
    { fromDate, toDate },
    {},
  ]
  let lastError: unknown
  for (const dates of attempts) {
    try {
      return await readCampaignApi({ action: 'campaignsHistory', ...dates })
    } catch (e) {
      lastError = e
    }
  }
  throw lastError
}
export async function readCampaignReport(campaignId: string) {
  return readCampaignApi({ action: 'campaignReport', campaignId: Number(campaignId) })
}

// ---------- שליחת הודעה קולית לקבוצה (קמפיין) ----------
// טקסט מוקרא (audioText) או הקלטה (WAV, multipart). keysAction-N לפי ההגדרה. demo=true — רק בדיקת מחיר בלי חיוג.
export async function runCampaign(opts: {
  phones: string[]
  title: string
  text?: string
  wav?: Blob
  keysAction: Record<string, string>
  dialRetries: number
  demo?: boolean
  sendTime?: string // 'yy-mm-dd hh:ii:ss' בשעון ישראל — שליחה מתוזמנת (עד 21 יום קדימה)
}) {
  const common: Record<string, string> = {
    action: 'campaignRun',
    apiKey: apiKey(),
    title: opts.title.slice(0, 50),
    dialRetries: String(Math.min(5, Math.max(0, opts.dialRetries))),
    betweenRetries: '20',
    reasonableHours: 'yes',
    ...(opts.demo ? { demo: 'yes' } : {}),
    ...(opts.sendTime ? { sendTime: opts.sendTime } : {}),
  }
  for (const [d, v] of Object.entries(opts.keysAction)) common[`keysAction-${d}`] = v
  let res: Response
  if (opts.wav) {
    const fd = new FormData()
    for (const [k, v] of Object.entries(common)) fd.append(k, v)
    fd.append('phones', opts.phones.join(','))
    fd.append('audioFile', opts.wav, 'message.wav')
    res = await fetch(baseUrl('campaignApi.php'), { method: 'POST', headers: { 'X-Api-Key': apiKey() }, body: fd, signal: AbortSignal.timeout(60000) })
  } else {
    res = await fetch(baseUrl('campaignApi.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey() },
      body: JSON.stringify({ ...common, phones: opts.phones, audioText: opts.text || '' }),
      signal: AbortSignal.timeout(30000),
    })
  }
  const json = (await res.json().catch(() => null)) as PbxResponse | null
  if (!json) throw new Error(`המרכזיה החזירה תשובה לא קריאית (HTTP ${res.status})`)
  if (String(json.status).toLowerCase() !== 'ok') throw new Error(`${json.note || 'שגיאה מהמרכזיה'} (קוד ${json.errorCode ?? '?'})`)
  return json as PbxResponse & { campaignId?: string | number; phones?: number; errorPhones?: number; blockedPhones?: number; billing?: string; accountSum?: string; fileLong?: number }
}

// ---------- מצב הטלפונים במחשב (שלוחות SIP) — בלי פרטי התחברות ----------
export async function readSipStatus() {
  const json = await readIvr({ action: 'sipList' })
  return ((json?.extensions || []) as any[]).map((e) => ({
    name: String(e.name || ''),
    extension: String(e.extension || ''),
    online: Number(e.online) === 1,
    enabled: Number(e.enabled ?? 1) === 1,
  }))
}

// ---------- חיוב ושימוש בחשבון (מפתח חשבון נפרד) ----------
export async function readAccountUsage() {
  const key = process.env.TECHNOLINE_ACCOUNT_KEY
  if (!key) throw new Error('TECHNOLINE_ACCOUNT_KEY לא מוגדר')
  const res = await fetch('https://api.tlivr.com/accountApi.php?action=usage', {
    headers: { 'X-Account-Key': key },
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  if (!json?.ok) throw new Error(json?.error ? `שגיאה מטכנוליין: ${json.error}` : `תשובה לא קריאה (HTTP ${res.status})`)
  return json as { systems: { plan: string; monthly: number; wallet: number; overage: number; numbers: number; extensions: number }[]; total_monthly: number; charged_this_month: number }
}

// ביטול קמפיין (בעיקר מתוזמן שעוד לא יצא) — סופי, אי אפשר להחזיר
export async function stopCampaign(campaignId: string) {
  const json = await readCampaignApi({ action: 'campaignStop', campaignId: Number(campaignId) })
  const code = Number(json?.errorCode ?? 0)
  if (code !== 0) throw new Error(code === 25 ? 'הקמפיין לא נמצא בטכנוליין' : `שגיאה מהמרכזיה (קוד ${code})`)
  return true
}
