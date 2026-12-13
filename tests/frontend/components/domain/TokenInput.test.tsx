import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { TokenInput } from '@renderer/components/domain/TokenInput'
afterEach(cleanup)

const OPTIONS = [{ name: 'auth' }, { name: 'bugfix' }]

function Harness({ initial = [] as string[] }) {
  const [values, setValues] = useState(initial)
  return (
    <>
      <label htmlFor="t">Tags</label>
      <TokenInput id="t" kind="tag" values={values} options={OPTIONS} onChange={setValues} />
    </>
  )
}
const pills = () =>
  within(screen.getByRole('list', { name: 'Chosen tags' }))
    .queryAllByRole('listitem')
    .map((li) => li.textContent?.replace('×', ''))

describe('TokenInput', () => {
  it('adds with Enter and a comma, reusing existing spellings and skipping duplicates', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByRole('combobox', { name: 'Tags' })
    await user.type(input, 'AUTH{Enter}')
    await user.type(input, 'urgent,')
    await user.type(input, 'auth{Enter}')
    expect(pills()).toEqual(['auth', 'Newurgent'])
  })

  it('adds every name in pasted comma-separated text', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    await user.paste('bugfix, x , ,y')
    expect(pills()).toEqual(['bugfix', 'Newx', 'Newy'])
  })

  it('removes with the × button and Backspace in the empty field', async () => {
    const user = userEvent.setup()
    render(<Harness initial={['auth', 'bugfix', 'x']} />)
    await user.click(screen.getByRole('button', { name: 'Remove tag bugfix' }))
    expect(pills()).toEqual(['auth', 'Newx'])
    await user.keyboard('{Backspace}')
    expect(pills()).toEqual(['auth'])
  })

  it('leaves chosen names out of the menu', async () => {
    const user = userEvent.setup()
    render(<Harness initial={['auth']} />)
    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['bugfix'])
  })

  it('picks an existing name that holds a comma as one name', async () => {
    const user = userEvent.setup()
    function Comma() {
      const [values, setValues] = useState<string[]>([])
      return (
        <>
          <label htmlFor="c">Tags</label>
          <TokenInput
            id="c"
            kind="tag"
            values={values}
            options={[{ name: 'red, green' }]}
            onChange={setValues}
          />
        </>
      )
    }
    render(<Comma />)
    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    await user.click(screen.getByRole('option', { name: 'red, green' }))
    expect(pills()).toEqual(['red, green'])
  })
})
