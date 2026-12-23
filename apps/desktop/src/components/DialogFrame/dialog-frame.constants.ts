/**
 * The dialog width scale. Each entry also carries the alert dialog's
 * `data-size` variant, because the shadcn alert dialog sets its own width
 * under that variant and would otherwise win on specificity.
 */
export const DIALOG_WIDTH = {
  /** Simple confirmations, such as revoking a device. */
  confirm: 'sm:max-w-[400px] data-[size=default]:sm:max-w-[400px]',
  /** Confirmations that list the work they interrupt. */
  interrupt: 'sm:max-w-[440px] data-[size=default]:sm:max-w-[440px]',
  /** Dialogs with content of their own: update, usage, companion. */
  wide: 'sm:max-w-[480px] data-[size=default]:sm:max-w-[480px]',
  palette: 'sm:max-w-[600px]',
} as const

export type DialogWidth = keyof typeof DIALOG_WIDTH
