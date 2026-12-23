// Opt-in diagnostics for external input methods. Never record input text.
const TRACE_KEY = 'agent-terminal:trace-input'

export function installInputTrace(host: HTMLElement): {
  onData: (data: string) => void
  dispose: () => void
} {
  let enabled = false
  try {
    enabled = localStorage.getItem(TRACE_KEY) === '1'
  } catch {
    // Storage can be unavailable in a restricted webview.
  }
  if (!enabled) return { onData: () => {}, dispose: () => {} }

  const types = [
    'keydown',
    'paste',
    'beforeinput',
    'input',
    'compositionstart',
    'compositionend',
  ]
  const start = performance.now()
  function trace(event: Event) {
    const input = event instanceof InputEvent ? event : null
    const target =
      event.target instanceof HTMLTextAreaElement ? event.target : null
    // biome-ignore lint/suspicious/noConsole: explicitly enabled input diagnostics
    console.debug('[terminal-input]', {
      ms: Math.round(performance.now() - start),
      event: event.type,
      inputType: input?.inputType,
      isComposing: input?.isComposing,
      trusted: event.isTrusted,
      textareaLength: target?.value.length,
    })
  }
  for (const type of types) host.addEventListener(type, trace, true)
  return {
    onData: (data) => {
      // biome-ignore lint/suspicious/noConsole: explicitly enabled input diagnostics
      console.debug('[terminal-input]', {
        ms: Math.round(performance.now() - start),
        event: 'pty-write',
        length: data.length,
        bracketedPaste:
          data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~'),
      })
    },
    dispose: () => {
      for (const type of types) host.removeEventListener(type, trace, true)
    },
  }
}
