// Which files are read as Office documents (main/ai/office-text.js).
export const WORD = /\.(docx?|docm|dotx)$/i
export const SHEET = /\.(xls|xlsx|xlsm|xlsb|xltx|ods|numbers)$/i
const OTHER = /\.(pptx|pptm|ppsx|odp|odt|rtf|epub)$/i
export const isOffice = (name) => [WORD, SHEET, OTHER].some((kind) => kind.test(String(name || '')))
// No library reads these; the program they come from can save a newer kind.
export const needsResaving = (name) => /\.(ppt|pps|key|pages|wps|dps)$/i.test(String(name || ''))
