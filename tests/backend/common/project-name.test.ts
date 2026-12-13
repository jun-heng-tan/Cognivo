import { describe, expect, it } from 'vitest'
import { UNKNOWN_PROJECT, projectName } from '../../../src/main/common/project-name'

describe('projectName', () => {
  it('is the last path segment only, for POSIX and Windows paths', () => {
    expect(projectName('/Users/x/work/app')).toBe('app')
    expect(projectName('C:\\Users\\x\\app')).toBe('app')
    expect(projectName('/Users/x/work/app/')).toBe('app')
  })
  it('is Unknown for a missing or empty folder', () => {
    expect(projectName(null)).toBe(UNKNOWN_PROJECT)
    expect(projectName('')).toBe(UNKNOWN_PROJECT)
    expect(projectName('/')).toBe(UNKNOWN_PROJECT)
  })
})
