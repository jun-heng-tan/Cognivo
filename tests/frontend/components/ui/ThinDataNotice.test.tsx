import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { NotAvailableYet } from '@renderer/components/ui/NotAvailableYet'
import { ThinDataNotice } from '@renderer/components/ui/ThinDataNotice'

describe('ThinDataNotice and NotAvailableYet', () => {
  it('says what is needed', () => {
    render(<ThinDataNotice needed="10 rated sessions" />)
    expect(screen.getByRole('heading', { name: 'Not enough data' })).toBeTruthy()
    expect(screen.getByText(/10 rated sessions/)).toBeTruthy()
  })
  it('placeholder panel states the reason', () => {
    render(<NotAvailableYet title="Skills">Skill use is not read yet.</NotAvailableYet>)
    expect(screen.getByRole('heading', { name: 'Skills' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Not available yet' })).toBeTruthy()
    expect(screen.getByText('Skill use is not read yet.')).toBeTruthy()
  })
})
