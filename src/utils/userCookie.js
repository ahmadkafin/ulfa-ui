export const USER_NAME_COOKIE = 'ULFA_USER_NAME'

/**
 * Read and decode a cookie value by exact name from `document.cookie` or a provided cookie string.
 */
export function getCookieValue(name, cookieString) {
  let source = ''
  if (typeof cookieString === 'string') {
    source = cookieString
  } else if (typeof document !== 'undefined') {
    try {
      source = document.cookie || ''
    } catch {
      source = ''
    }
  }

  if (!source || !name) return ''

  const segments = source.split(';')
  for (const segment of segments) {
    const trimmed = segment.trim()
    if (!trimmed) continue

    const eqIndex = trimmed.indexOf('=')
    if (eqIndex === -1) continue

    const key = trimmed.slice(0, eqIndex).trim()
    if (key !== name) continue

    let rawValue = trimmed.slice(eqIndex + 1).trim()
    rawValue = rawValue.replace(/^"(.*)"$/, '$1')
    const normalizedSpaces = rawValue.replace(/\+/g, ' ')

    try {
      return decodeURIComponent(normalizedSpaces).trim()
    } catch {
      return normalizedSpaces.trim()
    }
  }

  return ''
}

/**
 * Read the `ULFA_USER_NAME` cookie value.
 */
export function getUserNameFromCookie(cookieString) {
  return getCookieValue(USER_NAME_COOKIE, cookieString)
}

/**
 * Convert a full name into up to two uppercase initials (e.g. 'AHMAD KAFIN' -> 'AK', 'DZAKI' -> 'D').
 */
export function getUserInitials(name) {
  if (typeof name !== 'string') return ''
  const trimmed = name.trim()
  if (!trimmed) return ''

  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''

  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] || '')
    .join('')
    .toUpperCase()
}

/**
 * Read `ULFA_USER_NAME` from cookies and derive uppercase initials.
 */
export function getUserInitialsFromCookie(cookieString) {
  return getUserInitials(getUserNameFromCookie(cookieString))
}
