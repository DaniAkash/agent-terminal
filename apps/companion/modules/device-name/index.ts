import { requireOptionalNativeModule } from 'expo'

interface DeviceNameModule {
  get(): string | null
}

/**
 * The name the owner gave this device, e.g. "Galaxy M52 5G", or null
 * when the platform does not say. Android only: iOS hides the name the
 * owner chose unless Apple grants a special entitlement, so it would only
 * ever read "iPhone". Null too when the native module is missing.
 */
export function deviceFriendlyName(): string | null {
  try {
    const name =
      requireOptionalNativeModule<DeviceNameModule>('DeviceName')?.get()
    return name?.trim() ? name.trim() : null
  } catch {
    return null
  }
}
