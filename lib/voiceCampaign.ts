// הודעה קולית לקבוצה — הגדרות מקשים (משותף לדפדפן ולשרת)
export type KeyAction = 'none' | 'answer' | 'replay' | 'secretary'
export type KeyConfig = { action: KeyAction; label?: string; reply?: string }
export type KeysMap = Record<string, KeyConfig> // '1'..'8'

export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  none: 'לא פעיל',
  answer: 'תשובה (נרשמת בדוח)',
  replay: 'השמעה חוזרת',
  secretary: 'העברה למזכירות',
}

export const DEFAULT_REPLY = 'תודה, תשובתך נרשמה. יום טוב.'
export const SECRETARY_REPLY = 'מעבירים אותך למזכירות, נא להמתין.'
// הנתב "לכולם" (שלוחה 1 — מזכירות) במרכזיה
export const SECRETARY_ROUTER_ID = '1'
export const MAX_RECIPIENTS = 500
