'use dom'

import {
  COLOR_ROLES,
  coreThemeHex,
  linkifyRows,
  MOBILE_ADAPTATIONS,
  openableHref,
  rgbHex,
  TERMINAL_THEMES,
  type Theme,
} from '@agent-terminal/core-ui'
import { WTerm } from '@wterm/dom'
import '@wterm/dom/css'
import { GhosttyCore } from '@wterm/ghostty'
// @ts-expect-error Metro routes this through the inlining transformer in
// metro.config.js, which has no types.
import wasmAsset from '@wterm/ghostty/ghostty-vt.wasm'
import type { DOMImperativeFactory, DOMProps } from 'expo/dom'
import { useDOMImperativeHandle } from 'expo/dom'
import { type Ref, useEffect, useRef } from 'react'
import { assetUrl } from './ghostty-wasm.helpers'
import {
  bootFailureMessage,
  renderBootFailure,
} from './terminal-boot-error.helpers'
import {
  type TerminalCallbacks,
  useTerminalCallbackRefs,
} from './terminal-callbacks.hooks'

type Args = Parameters<DOMImperativeFactory[string]>

export interface TerminalHandle extends DOMImperativeFactory {
  write: (...args: Args) => void
  clear: (...args: Args) => void
  fit: (...args: Args) => void
  /** Drop focus so the next tap on the terminal can take it again. */
  blurInput: (...args: Args) => void
}

interface TerminalDomProps extends TerminalCallbacks {
  ref: Ref<TerminalHandle>
  /** The phone's theme; the terminal follows it, as the desktop's does. */
  scheme: Theme
  dom?: DOMProps
}

/** Erase the screen, erase the scrollback, home the cursor. */
const CLEAR_SEQUENCE = '\x1b[2J\x1b[3J\x1b[H'

// ghostty budgets scrollback in bytes, not lines, and allocates it in
// pages, so the retained row count falls as the terminal gets wider.
// Measured against this core: 2 MB holds about 2,085 rows at the 57
// columns a phone shows, covering the 2,000 lines xterm was configured
// for here. The default is 10,000 bytes, about 1,260 rows at that width.
const SCROLLBACK_BYTES = 2_000_000

const PAD = MOBILE_ADAPTATIONS.terminalPadding
const FONT_SIZE = MOBILE_ADAPTATIONS.terminalFontSize

/** A fresh copy each time: setThemeColors wants a mutable palette. */
function themeColors(scheme: Theme) {
  const colors = TERMINAL_THEMES[scheme]
  return { ...colors, palette: [...colors.palette] }
}

// wterm draws cells as DOM nodes and lets the scrollback be a real
// overflow container, so a finger scrolls it the way it scrolls any
// other page. The whole touch-scroll shim xterm needed is gone with it.
// `overscroll-behavior` keeps a flick at the top of the scrollback from
// becoming a pull-to-refresh on the WebView itself. Rows size off
// --term-row-height, set here as on Android so both platforms agree.
function hostCss(background: string): string {
  return `
  html, body { margin: 0; padding: 0; background: ${background}; }
  .wterm {
    width: 100vw;
    height: 100vh;
    box-sizing: border-box;
    padding: ${PAD.top}px ${PAD.side}px ${PAD.bottom}px;
    border-radius: 0;
    box-shadow: none;
    overscroll-behavior: contain;
    -webkit-text-size-adjust: 100%;
    --term-font-family: ui-monospace, "SF Mono", Menlo, monospace;
    --term-font-size: ${FONT_SIZE}px;
    --term-line-height: 1.2;
    --term-row-height: ${Math.round(FONT_SIZE * 1.2)}px;
  }
`
}

export default function TerminalDom({
  onData,
  onResize,
  onReady,
  onOpenUrl,
  scheme,
  ref,
}: TerminalDomProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<WTerm | null>(null)
  // The boot effect runs once, so it reads the theme current when the
  // terminal comes up from here rather than from its closure.
  const schemeRef = useRef(scheme)
  const background = rgbHex(TERMINAL_THEMES[scheme].background)

  const {
    onData: onDataRef,
    onResize: onResizeRef,
    onReady: onReadyRef,
    onOpenUrl: onOpenUrlRef,
  } = useTerminalCallbackRefs({ onData, onResize, onReady, onOpenUrl })

  useDOMImperativeHandle(ref, () => ({
    write: (...args: Args) => {
      const data = args[0]
      if (typeof data === 'string') termRef.current?.write(data)
    },
    clear: () => {
      termRef.current?.write(CLEAR_SEQUENCE)
    },
    fit: () => {
      termRef.current?.fit()
    },
    // The keyboard is raised by focus CHANGING, and the terminal keeps
    // its hidden textarea focused after the keyboard goes away, so a
    // later tap is not a change and the keyboard never returns. Giving
    // the focus up when the keyboard does leaves the next tap able to
    // take it, which is the path that raises the keyboard on a freshly
    // opened session.
    blurInput: () => {
      const textarea = termRef.current?.element.querySelector('textarea')
      textarea?.blur()
    },
  }))

  // The refs exist to keep the callbacks themselves out of this effect's
  // dependency graph: listing them would remount the terminal on every
  // parent render, which is the remount the indirection exists to stop.
  // The ref objects are listed instead, and they keep one identity for the
  // component's lifetime, so the effect still runs exactly once.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let disposed = false
    let term: WTerm | null = null
    let core: GhosttyCore | null = null
    let linkObserver: MutationObserver | null = null
    let linkFrame = 0

    // The WebView cannot open a link itself, and following one in place
    // would replace the terminal with the page. Every anchor is routed
    // out to the OS instead, and only after its scheme checks out: an
    // OSC 8 href is written by whatever produced the output.
    function onClickCapture(e: MouseEvent) {
      const anchor = (e.target as Element | null)?.closest('a[href]')
      if (!anchor) return
      e.preventDefault()
      const href = openableHref(anchor.getAttribute('href'))
      if (href) void onOpenUrlRef.current(href)
    }

    container.addEventListener('click', onClickCapture, { capture: true })

    async function boot(host: HTMLDivElement) {
      // Metro has no notion of the `new URL(..., import.meta.url)` asset
      // pattern the default loader uses, so the binary is located for it.
      core = await GhosttyCore.load({
        wasmPath: assetUrl(wasmAsset),
        scrollbackLimit: SCROLLBACK_BYTES,
        ...coreThemeHex(TERMINAL_THEMES[schemeRef.current]),
      })
      if (disposed) {
        core.dispose()
        return
      }

      term = new WTerm(host, {
        core,
        autoResize: true,
        cursorBlink: true,
        // Registered up front rather than after init, so the resize from
        // the default 80x24 to the container's real size reaches the
        // native side. Otherwise the desktop renders its snapshot at
        // whatever size the tab was created with and the first paint on
        // the phone is wrong.
        onData: (data) => {
          void onDataRef.current(data)
        },
        onResize: (cols, rows) => {
          void onResizeRef.current(cols, rows)
        },
      })
      await term.init()
      if (disposed) {
        term.destroy()
        core.dispose()
        return
      }

      term.setThemeColors(themeColors(schemeRef.current))

      // wterm anchors OSC 8 hyperlinks only, so a printed URL is plain
      // text until it is wrapped. wterm also rebuilds a row's markup on
      // every repaint, which discards the previous pass's anchors, so
      // this reapplies per frame rather than once. Coalescing into an
      // animation frame keeps a burst of output to one sweep.
      linkifyRows(host)
      linkObserver = new MutationObserver(() => {
        if (disposed || linkFrame !== 0) return
        linkFrame = requestAnimationFrame(() => {
          linkFrame = 0
          if (!disposed) linkifyRows(host)
        })
      })
      linkObserver.observe(host, { childList: true, subtree: true })

      termRef.current = term
      void onReadyRef.current()
    }

    boot(container).catch((err: unknown) => {
      console.error('[TerminalDom] wterm boot failed:', err)
      // boot can reject after it has built a terminal, a WASM instance or
      // both, and the component stays mounted to show the message. Release
      // them here rather than holding a live core behind an error screen,
      // and before the surface those nodes belong to is replaced: a
      // terminal destroyed after its host was emptied is a terminal tidying
      // up nodes that are already gone. Clearing the handles is what keeps
      // unmount from reaching the same objects a second time.
      linkObserver?.disconnect()
      linkObserver = null
      if (linkFrame !== 0) {
        cancelAnimationFrame(linkFrame)
        linkFrame = 0
      }
      term?.destroy()
      term = null
      core?.dispose()
      core = null
      termRef.current = null
      // A console line is invisible in a release build, so a failed boot
      // used to read as an app that renders nothing at all. Say what
      // happened on the surface the terminal would have occupied.
      const roles = COLOR_ROLES[schemeRef.current]
      renderBootFailure(container, bootFailureMessage(err), {
        background: roles.surface0,
        foreground: roles.fg1,
        muted: roles.fg2,
      })
    })

    return () => {
      disposed = true
      container.removeEventListener('click', onClickCapture, { capture: true })
      linkObserver?.disconnect()
      if (linkFrame !== 0) cancelAnimationFrame(linkFrame)
      term?.destroy()
      // destroy() leaves a host-supplied core alone by design, so the
      // WASM instance behind it is this component's to release.
      core?.dispose()
      termRef.current = null
    }
  }, [onDataRef, onResizeRef, onReadyRef, onOpenUrlRef])

  // Syncing an external system: repaint the running terminal when the
  // phone's theme changes, in place, so the scrollback survives. Before
  // boot finishes there is no terminal yet and boot applies the theme.
  useEffect(() => {
    schemeRef.current = scheme
    termRef.current?.setThemeColors(themeColors(scheme))
  }, [scheme])

  return (
    <>
      <style>{hostCss(background)}</style>
      <div
        ref={containerRef}
        style={{ width: '100vw', height: '100vh', background }}
      />
    </>
  )
}
