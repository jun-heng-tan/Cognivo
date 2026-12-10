import { useEffect, useRef, useState } from 'react'

/** Passes text through at most once per `minMs`; the latest text wins when the wait ends. */
export function useThrottledText(text: string, minMs: number): string {
  const [shown, setShown] = useState(text)
  const last = useRef(0)
  useEffect(() => {
    if (text === shown) return
    const wait = Math.max(0, last.current + minMs - Date.now())
    const t = setTimeout(() => {
      last.current = Date.now()
      setShown(text)
    }, wait)
    return () => clearTimeout(t)
  }, [text, shown, minMs])
  return shown
}
