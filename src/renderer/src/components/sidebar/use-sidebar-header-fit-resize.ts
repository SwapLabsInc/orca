import { createContext, useContext } from 'react'
import { useSidebarResize } from '@/hooks/useSidebarResize'

/** Width the titlebar header above the sidebar needs for its non-shrinking controls. */
export const SidebarHeaderMinWidthContext = createContext(0)

type SidebarResize<T extends HTMLElement> = typeof useSidebarResize<T>

export function useSidebarHeaderFitResize<T extends HTMLElement>(
  options: Parameters<SidebarResize<T>>[0]
): ReturnType<SidebarResize<T>> {
  const headerMinWidth = useContext(SidebarHeaderMinWidthContext)
  // Why: zooming out widens the traffic-light pad past the minimum; render at least that wide without rewriting the stored width.
  const minWidth = Math.min(options.maxWidth, Math.max(options.minWidth, headerMinWidth))
  return useSidebarResize<T>({ ...options, width: Math.max(options.width, minWidth), minWidth })
}
