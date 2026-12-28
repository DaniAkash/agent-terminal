import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { ExpoConfig } from 'expo/config'
import { version } from './package.json'

// Dev and production builds install side by side, so the identifier is the
// only thing that distinguishes them. Everything else about the two builds
// is identical on purpose: a variant that differs in behaviour stops being
// a rehearsal for the release.
const isProd = process.env.APP_VARIANT === 'production'
const suffix = isProd ? '' : '.dev'

// Play rejects a versionCode it has already seen, so CI derives this from
// the release tag rather than from anything in the tree. The local fallback
// is only ever used by builds that never reach a store.
const buildNumber = process.env.BUILD_NUMBER ?? '1'

/**
 * Client config for FCM registration, and only when it is really there.
 *
 * Never committed: it carries a Google cloud project identifier, so CI
 * writes it from a secret. Naming it unconditionally made a missing
 * file a prebuild failure rather than a build without push, because the
 * Google Services config plugin copies the path during prebuild and
 * errors when it cannot find it. The Android release workflow still
 * fails loudly on the missing secret, before prebuild runs, so the loud
 * failure stays where it belongs and a local build without credentials
 * prebuilds with push simply unregistered.
 */
function resolveGoogleServicesFile(): string | undefined {
  const path = process.env.GOOGLE_SERVICES_JSON ?? './google-services.json'
  // Resolved against the project root rather than the working
  // directory: the path in the config is read relative to the project,
  // and the config itself is loaded from workspace scripts that run
  // from the repo root.
  const resolved = isAbsolute(path) ? path : join(__dirname, path)
  if (existsSync(resolved)) return path
  console.warn(
    `[app.config] no Firebase client config at ${path}, Android push will not register`,
  )
  return undefined
}

const googleServicesFile = resolveGoogleServicesFile()

const JETBRAINS_MONO = [
  { path: './assets/fonts/JetBrainsMono-Regular.ttf', weight: 400 },
  { path: './assets/fonts/JetBrainsMono-Medium.ttf', weight: 500 },
  { path: './assets/fonts/JetBrainsMono-SemiBold.ttf', weight: 600 },
]

const config: ExpoConfig = {
  name: 'Agent Terminal',
  slug: 'companion',
  version,
  scheme: 'agent-terminal-companion',
  experiments: { typedRoutes: true },
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    // Keeps `.companion`, unlike Android. The desktop app already owns
    // `com.daniakash.agent-terminal` as its bundle id, and on Apple that is
    // a real collision.
    bundleIdentifier: `com.daniakash.agent-terminal.companion${suffix}`,
    // iPad runs an iPhone-only app in a small compatibility window, which
    // is what this app was doing. The terminal already resizes with its
    // container, so the larger canvas needs no separate layout.
    supportsTablet: true,
    buildNumber,
    infoPlist: {
      NSAppTransportSecurity: {
        NSAllowsLocalNetworking: true,
      },
      // Scoped deliberately. Push notifications mean notification text
      // now leaves the network through Expo and the platform push
      // service, so the old blanket "no traffic leaves your network"
      // became untrue the moment this feature shipped. Terminal output
      // and keystrokes still never leave.
      NSLocalNetworkUsageDescription:
        'Agent Terminal connects to your desktop over your local Wi-Fi to stream terminal output. Your terminal output and keystrokes never leave your network.',
      // Every cryptographic operation here is Apple's own: URLSession for
      // TLS, CryptoKit and expo-crypto for SHA-256, Keychain for storage.
      // Nothing proprietary and no bundled crypto library, so the use is
      // exempt. Declaring it in the binary stops App Store Connect asking
      // on every upload, which is what keeps the release scriptable.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    // Spread rather than assigned: the key has to be absent, not
    // undefined, when there is no file. See resolveGoogleServicesFile.
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // No `.companion` here, and not an oversight: hyphens are illegal in
    // Android package names, so this is the direct translation of the
    // desktop's `com.daniakash.agent-terminal`. The desktop never ships to
    // Android, so the two cannot collide. Bound permanently to the Play
    // listing by the first upload.
    package: `com.daniakash.agent_terminal${suffix}`,
    versionCode: Number(buildNumber),
    adaptiveIcon: {
      backgroundColor: '#0A0B0C',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Pulled in transitively, never used by this app, and each one costs a
    // question on the Play Data Safety form that we would have to answer
    // about behaviour we do not have. Removing them keeps the declared
    // surface equal to the real one.
    // POST_NOTIFICATIONS is deliberately absent from this list: it is
    // the one permission push actually needs on Android 13+.
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  plugins: [
    'expo-router',
    [
      'expo-notifications',
      {
        // Android draws the status-bar icon as a silhouette, so it has
        // to be the monochrome mark. Reusing the adaptive icon's
        // monochrome layer rather than adding a near-identical asset.
        icon: './assets/android-icon-monochrome.png',
        color: '#0e0f10',
        // Decides which APNs environment Expo registers the token
        // against, and TestFlight is production. Set explicitly rather
        // than relying on Xcode to rewrite the entitlement during export:
        // the plugin's own default is `development`, and a build that
        // ships it registers a sandbox token and then receives nothing,
        // with no error anywhere. The iOS lane asserts the shipped value
        // because this key is undocumented and could become a no-op.
        mode: isProd ? 'production' : 'development',
      },
    ],
    'expo-secure-store',
    // Chrome mono, matching the desktop's JetBrains Mono. React Native
    // resolves one family name, not a stack, so three static faces share
    // the family "JetBrains Mono" and fontWeight picks the face: iOS reads
    // the family from the files, Android from this XML family.
    [
      'expo-font',
      {
        ios: { fonts: JETBRAINS_MONO.map((face) => face.path) },
        android: {
          fonts: [
            { fontFamily: 'JetBrains Mono', fontDefinitions: JETBRAINS_MONO },
          ],
        },
      },
    ],
    // Required from SDK 58 onward. `expo install --fix` could not add it
    // itself because this config is dynamic, so it is listed by hand.
    'expo-status-bar',
    // Bundles the Lucide font into the binary instead of leaving it to
    // expo-font's runtime loader. Expo's guidance is to list the icon
    // package itself here and never to point the expo-font plugin at a
    // path inside node_modules, which fails the build.
    '@react-native-vector-icons/lucide',
    [
      'expo-camera',
      {
        cameraPermission:
          'Agent Terminal uses the camera to scan the pairing QR shown on your desktop.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          networkSecurityConfig: './network-security-config.xml',
          // Dex is the largest thing the user actually downloads: 49.8 MB
          // uncompressed in the 1.3.0 bundle, against 4.5 MB of JS and a
          // per-ABI slice of native code. R8 is the only thing that
          // shrinks it, since it leaves the Hermes bundle and the .so
          // files alone.
          //
          // It also ends the Play warning about a missing deobfuscation
          // file. That warning is not about a mapping that failed to
          // upload, it is about there having been nothing to map: with
          // minification off, no mapping exists. Once R8 runs, the
          // Android Gradle Plugin writes the mapping into the bundle's
          // own metadata and Play reads it from there, the same route the
          // native debug symbols already take in withAndroidRelease.
          enableMinifyInReleaseBuilds: true,
          // Only legal alongside minification, and the two are worth
          // having together: the resource shrinker uses R8's reachability
          // analysis to decide what is unused.
          enableShrinkResourcesInReleaseBuilds: true,
        },
      },
    ],
    './plugins/withIosDeploymentTarget',
    './plugins/withAndroidRelease',
  ],
  extra: {
    // Required by getExpoPushTokenAsync, which rejects without it. Read
    // from the environment rather than committed: it is bound to an
    // Expo account, and a build without it reports push as unsupported
    // instead of crashing.
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
}

export default config
