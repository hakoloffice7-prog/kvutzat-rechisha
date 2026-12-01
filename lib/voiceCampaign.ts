// הודעה קולית לקבוצה — הגדרות מקשים (משותף לדפדפן ולשרת)
export type KeyAction = 'none' | 'answer' | 'replay' | 'secretary' | 'route'
// route: target = נתיב שלוחה במרכזיה ("/2") או "phone:05XXXXXXXX"
export type KeyConfig = { action: KeyAction; label?: string; reply?: string; target?: string }
export type KeysMap = Record<string, KeyConfig> // '1'..'8'

export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  none: 'לא פעיל',
  answer: 'תשובה (נרשמת בדוח)',
  replay: 'השמעה חוזרת',
  secretary: 'העברה למזכירות',
  route: 'העברה לשלוחה / לטלפון',
}

// שלוחות פעילות בתפריט הראשי (לפי המבנה במרכזיה) — לאן אפשר להעביר
export const ROUTE_TARGETS: { value: string; label: string }[] = [
  { value: '/1', label: '1 — מזכירות' },
  { value: '/2', label: '2 — מטבחים' },
  { value: '/3', label: '3 — פלר' },
  { value: '/7', label: '7 — תפריט הנציגים' },
  { value: '/8', label: '8 — השארת הודעה' },
  { value: 'phone', label: 'מספר טלפון...' },
]
export function routeTargetLabel(target?: string) {
  if (!target) return ''
  if (target.startsWith('phone:')) return `טלפון ${target.slice(6)}`
  return ROUTE_TARGETS.find((t) => t.value === target)?.label.replace(/^\d+ — /, '') || target
}

export const DEFAULT_REPLY = 'תודה, תשובתך נרשמה. יום טוב.'
export const SECRETARY_REPLY = 'מעבירים אותך למזכירות, נא להמתין.'
// הנתב "לכולם" (שלוחה 1 — מזכירות) במרכזיה
export const SECRETARY_ROUTER_ID = '1'
export const MAX_RECIPIENTS = 500

// שדות אישיים בנוסח ההודעה — כל נמען שומע את הפרטים שלו
export const PERSONAL_VARS: { name: string; description: string }[] = [
  { name: 'שם', description: 'שם הלקוח' },
  { name: 'מספר_הזמנה', description: 'מספר ההזמנה' },
  { name: 'מוצר', description: 'המוצר שהזמין' },
  { name: 'כתובת', description: 'הכתובת' },
]
export type PersonalVars = Partial<Record<string, string>>
export function hasPersonalVars(text: string) {
  return PERSONAL_VARS.some((v) => text.includes(`{${v.name}}`))
}
export function renderPersonal(text: string, vars: PersonalVars) {
  return text
    .replace(/\{([^{}]+)\}/g, (_, n: string) => vars[n.trim()] ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim()
}
