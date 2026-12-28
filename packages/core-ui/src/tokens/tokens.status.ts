import type { StatusColors, Theme } from './tokens.types'

const LIGHT_RUNNING = '#156137'
const LIGHT_AWAITING = '#b26a00'
const LIGHT_AWAITING_TEXT = '#965800'

/**
 * Done shares running's green and warning shares awaiting's amber, so
 * those keys are the same values by construction rather than by copy.
 * Light running is dark enough to be its own text and to sit apart from
 * idle and error by lightness alone. Idle is a step lighter than running
 * at about 3.2:1, so it reads as quieter by lightness and not by hue.
 */
export const STATUS: Record<Theme, StatusColors> = {
  light: {
    running: LIGHT_RUNNING,
    runningText: LIGHT_RUNNING,
    done: LIGHT_RUNNING,
    doneText: LIGHT_RUNNING,
    awaiting: LIGHT_AWAITING,
    awaitingText: LIGHT_AWAITING_TEXT,
    error: '#c23648',
    errorText: '#b8323f',
    idle: 'rgba(20, 22, 25, 0.48)',
    warning: LIGHT_AWAITING,
    warningText: LIGHT_AWAITING_TEXT,
  },
  dark: {
    running: '#9ece6a',
    runningText: '#9ece6a',
    done: '#9ece6a',
    doneText: '#9ece6a',
    awaiting: '#e0af68',
    awaitingText: '#e0af68',
    error: '#f7768e',
    errorText: '#f7768e',
    idle: 'rgba(230, 232, 235, 0.39)',
    warning: '#e0af68',
    warningText: '#e0af68',
  },
}
