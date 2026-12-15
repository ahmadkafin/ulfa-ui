import { describe, expect, it } from 'vitest'
import {
  USER_NAME_COOKIE,
  getCookieValue,
  getUserInitials,
  getUserInitialsFromCookie,
  getUserNameFromCookie,
} from '../utils/userCookie.js'

describe('userCookie utilities', () => {
  describe('getUserInitials', () => {
    it('extracts two uppercase initials for multi-word names', () => {
      expect(getUserInitials('AHMAD KAFIN')).toBe('AK')
      expect(getUserInitials('ahmad kafin')).toBe('AK')
      expect(getUserInitials('  Ahmad   Kafin   Pratama  ')).toBe('AK')
    })

    it('extracts a single uppercase initial for single-word names', () => {
      expect(getUserInitials('DZAKI')).toBe('D')
      expect(getUserInitials('dzaki')).toBe('D')
    })

    it('returns empty string for blank or non-string inputs', () => {
      expect(getUserInitials('')).toBe('')
      expect(getUserInitials('   ')).toBe('')
      expect(getUserInitials(null)).toBe('')
      expect(getUserInitials(undefined)).toBe('')
    })
  })

  describe('getCookieValue & getUserNameFromCookie', () => {
    it('reads raw, URL-encoded, plus-encoded, and quoted cookie values', () => {
      expect(getUserNameFromCookie(`${USER_NAME_COOKIE}=DZAKI`)).toBe('DZAKI')
      expect(getUserNameFromCookie(`${USER_NAME_COOKIE}=AHMAD%20KAFIN`)).toBe('AHMAD KAFIN')
      expect(getUserNameFromCookie(`${USER_NAME_COOKIE}=AHMAD+KAFIN`)).toBe('AHMAD KAFIN')
      expect(getUserNameFromCookie(`${USER_NAME_COOKIE}="AHMAD KAFIN"`)).toBe('AHMAD KAFIN')
    })

    it('handles multiple cookies and values containing =', () => {
      const cookieStr = `session=abc=123==; ${USER_NAME_COOKIE}=AHMAD%20KAFIN; theme=dark`
      expect(getCookieValue('session', cookieStr)).toBe('abc=123==')
      expect(getUserNameFromCookie(cookieStr)).toBe('AHMAD KAFIN')
    })

    it('returns empty string when cookie is missing or malformed', () => {
      expect(getUserNameFromCookie('other=value')).toBe('')
      expect(getUserNameFromCookie('')).toBe('')
      expect(getUserNameFromCookie(`${USER_NAME_COOKIE}=%E0%A4%A`)).toBe('%E0%A4%A')
    })
  })

  describe('getUserInitialsFromCookie', () => {
    it('computes initials directly from cookie string', () => {
      expect(getUserInitialsFromCookie(`foo=1; ${USER_NAME_COOKIE}=AHMAD%20KAFIN`)).toBe('AK')
      expect(getUserInitialsFromCookie(`foo=1; ${USER_NAME_COOKIE}=DZAKI`)).toBe('D')
      expect(getUserInitialsFromCookie('foo=1')).toBe('')
    })
  })
})
