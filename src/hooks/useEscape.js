import { useEffect, useRef } from 'react'

// Esc closes ONLY the top-most open layer (lightbox over a detail overlay,
// a confirm over a modal…). One window listener for all layers. "Top" = the
// layer that OPENED last; layers opening in the same render are ordered
// parent-first (render order — effects would run child-first). The handler
// lives in a ref, so an inline `onClose` doesn't re-bind on every render.
let seq = 0
const layers = new Set() // { order, handler: ref }
const onKey = (e) => {
  // a field that handled Esc itself (cancel an inline rename, close the
  // @mention list) calls preventDefault → the layer around it stays open
  if (e.key !== 'Escape' || e.defaultPrevented || !layers.size) return
  let top = null
  for (const l of layers) if (!top || l.order.current > top.order.current) top = l
  top.handler.current?.()
}

export function useEscape(handler, enabled = true) {
  const ref = useRef(handler)
  ref.current = handler
  const order = useRef(0)
  const wasOn = useRef(false)
  if (enabled && !wasOn.current) order.current = ++seq // stamped when it opens
  wasOn.current = enabled
  useEffect(() => {
    if (!enabled) return
    const layer = { order, handler: ref }
    if (!layers.size) window.addEventListener('keydown', onKey)
    layers.add(layer)
    return () => {
      layers.delete(layer)
      if (!layers.size) window.removeEventListener('keydown', onKey)
    }
  }, [enabled])
}
