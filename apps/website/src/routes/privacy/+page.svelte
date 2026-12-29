<script lang="ts">
import { ArrowUpRight } from 'phosphor-svelte'
const LAST_UPDATED = '29 December 2026'
const CONTACT_EMAIL = 'hello@daniakash.com'
const sections = [
  { label: 'Overview', id: 'overview' },
  { label: 'The short version', id: 'short-version' },
  { label: 'What stays on your device', id: 'on-device' },
  { label: 'What leaves your device', id: 'leaves-device' },
  { label: 'Phone to desktop', id: 'pairing' },
  { label: 'What the apps never do', id: 'never' },
  { label: 'Retention and deletion', id: 'retention' },
  { label: 'Children', id: 'children' },
  { label: 'Changes to this policy', id: 'changes' },
  { label: 'Contact', id: 'contact' },
]
</script>
<main class="mx-auto max-w-6xl px-4 pt-14 sm:px-6 md:pt-20">
  <div class="grid gap-10 md:grid-cols-[220px_minmax(0,1fr)]">
    <aside class="hidden md:block">
      <nav aria-label="Privacy policy sections" class="sticky top-20">
        <h2 class="text-ui-label text-fg-3 px-2 font-medium">Privacy policy</h2>
        <ul class="mt-2 grid gap-0.5">
          {#each sections as section}
            <li>
              <a
                href={`#${section.id}`}
                class="text-fg-2 hover:bg-hover hover:text-fg-1 block rounded-md px-2 py-1 text-sm"
                >{section.label}</a
              >
            </li>
          {/each}
        </ul>
      </nav>
    </aside>
    <article
      class="prose prose-tokens prose-headings:font-semibold prose-headings:tracking-tight prose-h2:mt-12 prose-h2:scroll-mt-20 max-w-[72ch]"
    >
      <header id="overview" class="not-prose">
        <h1 class="text-fg-1 text-4xl font-semibold tracking-tight md:text-5xl">
          No servers. Nothing to collect.
        </h1>
        <p class="text-fg-2 mt-4 text-lg">
          This policy covers the Agent Terminal desktop app for macOS and Linux
          and the iOS and Android companion apps. Last updated {LAST_UPDATED}.
        </p>
        <div class="mt-4 flex flex-wrap gap-4 text-sm font-medium">
          <a href="#leaves-device" class="text-primary hover:underline"
            >What leaves your device</a
          ><a
            href="https://github.com/DaniAkash/agent-terminal"
            rel="noreferrer"
            class="inline-flex items-center gap-1"
            >Read the source <ArrowUpRight size={14} /></a
          >
        </div>
      </header>

      <section id="short-version">
        <h2>The short version</h2>
        <p>
          Agent Terminal has no backend. There is no Agent Terminal account, no
          sign-in, no analytics, no crash reporting, no advertising, and no
          third-party tracking SDK in any of the four apps. Nobody behind the
          project operates a server that your data could be sent to, so there is
          no profile of you anywhere to build, sell, or hand over.
        </p>
        <p>
          That is a statement about collection, not a claim that no byte ever
          leaves your machine. A handful of things are network features by
          nature: push notifications, checking for updates, reading your coding
          agent's own account quota, loading the terminal renderer on Android,
          and an is-the-phone-online check on iOS. Every one of them is listed
          below in plain language, including what it carries and whether you
          have to switch it on first.
        </p>
        <p>
          <strong
            >Your terminal output and your keystrokes are never uploaded
            anywhere.</strong
          >
          They travel only between your own devices, over your own local network
          or your own Tailscale network.
        </p>
      </section>

      <section id="on-device">
        <h2>What stays on your device</h2>
        <p>
          Everything the apps need in order to work is stored locally, by the
          operating system, under your control.
        </p>
        <ul>
          <li>
            <strong>Projects, tabs, and terminal history.</strong>
            Your terminal sessions run as ordinary local processes on your own
            machine. Their output lives in memory and in your own files, and the
            desktop app holds it nowhere else.
          </li>
          <li>
            <strong>Settings and preferences.</strong>
            Window layout, projects, agent choices, and feature toggles are
            written to the app's own configuration directory on your computer.
          </li>
          <li>
            <strong>Paired phones, on the desktop.</strong>
            The desktop keeps a record of each paired phone in your system
            credential store: the macOS Keychain, or the Secret Service on
            Linux. The record holds the phone's name, platform and model as the
            phone reported them, the time it paired, the time and address of its
            last connection, and its push token and notification settings if you
            switched push on. For the phone's access token it keeps only a
            SHA-256 hash, so reading that entry does not let anyone connect. On
            a Linux machine with no Secret Service available, the desktop keeps
            pairings in memory only, so they are forgotten when the app quits
            rather than written to a file.
          </li>
          <li>
            <strong>Your desktop, on the phone.</strong>
            The phone keeps its access token in the platform secure store,
            together with what it needs to find your desktop again: the
            desktop's local addresses and name, its certificate fingerprint,
            and, if Tailscale was running on the desktop, its Tailscale name and
            addresses.
          </li>
          <li>
            <strong>Your coding agent's credentials.</strong>
            Agent Terminal reads the credential files your agent CLIs already
            wrote, and only for providers you have explicitly enabled. It never
            copies, re-saves, or forwards them, and it never writes to them. On
            macOS it can also read an existing Claude Code Keychain item, but
            only after you click to authorize it, and it never raises that
            prompt on its own.
          </li>
          <li>
            <strong>Which agents are installed.</strong>
            To show the right icons, the app looks for agent executables in the
            usual places on your PATH. That is a local filesystem check and
            involves no network request.
          </li>
        </ul>
      </section>

      <section id="leaves-device">
        <h2>What leaves your device, and why</h2>
        <p>
          This is the part a privacy policy exists for, so it is the longest
          section. These are all of them.
        </p>

        <h3>Push notifications, if you switch them on</h3>
        <p>
          The companion app can notify you when an agent finishes or needs an
          answer. Push is <strong>off until you turn it on</strong>, and turning
          it on is the moment you consent to notification text leaving your
          local network, because it has to.
        </p>
        <p>
          When it is on, the desktop sends the notification to Expo's push
          service, which relays it to Apple's APNs or Google's FCM so your phone
          can be woken. These are not blank pings. By default the notification
          carries the same text as the desktop banner: the project and tab it
          came from, the agent's display name, and up to the first 200
          characters of the agent's own message. Apple or Google necessarily
          handle that text in transit, as they do for every push notification on
          every app.
        </p>
        <p>
          If you would rather they did not, the companion has a
          <strong>redact names</strong>
          setting. With it on, the notification becomes a generic prompt with no
          project name, no tab, no agent name, and no message text, and only the
          fact that something needs you survives. That setting is off by
          default, so the notifications are useful out of the box. Turning push
          off removes this entirely.
        </p>

        <h3>Checking for updates</h3>
        <p>
          Once per launch, a few seconds after the window opens, the desktop app
          fetches a small release manifest from GitHub to see whether a newer
          version exists. It is a plain request for a public file. The app
          attaches no account, no licence key, and no identifier it generated
          for you, and it says nothing about your projects, your agents, or your
          terminal. Like any request to any web server, it does reveal your IP
          address to GitHub at the moment it is made.
        </p>
        <p>
          Nothing is downloaded or installed without you clicking to accept it,
          and the app never restarts itself. There is currently no setting to
          switch the check off. On Linux the check still runs, but Linux builds
          are not published through that manifest, so it can never return an
          update there.
        </p>

        <h3>Agent Usage limits, if you enable it</h3>
        <p>
          Agent Terminal can show how much of your Claude Code, Codex, or other
          provider allowance is left. The feature is
          <strong>off until you enable it</strong>, and then each provider stays
          off until you select that one individually. Until you do, nothing is
          read and no request is made.
        </p>
        <p>
          When you enable a provider, the app reads the credentials that
          provider's own CLI already stored on your machine and asks
          <em>that provider's</em>
          own API how much allowance you have left, over HTTPS, to a fixed host,
          refusing redirects and with bounded timeouts. Your credentials are
          never copied, never written back, never passed to one provider's host
          from another's file, and never handed to the app's own interface.
          Nothing goes to us, because there is no us to send it to.
        </p>
        <p>
          One provider is worth calling out: Kimi's usage API expects the same
          device headers its own CLI sends, so enabling Kimi means its API also
          receives a device identifier, your computer's hostname, its operating
          system and architecture, and the app version. No other provider
          receives any of that. If you would rather not send it, leave Kimi
          unselected.
        </p>

        <h3>The terminal renderer on Android</h3>
        <p>
          The Android companion loads its terminal renderer from public package
          CDNs when you open a tab. Those CDNs therefore see your device's IP
          address and which file was requested, as they would for any file
          loaded from any CDN. No account, no identifier, and no terminal
          content is involved. The iOS companion does not do this: it ships the
          renderer inside the app.
        </p>

        <h3>A connectivity check on iOS</h3>
        <p>
          The companion needs to know whether the phone is online so it can
          reconnect to your desktop. On Android the operating system answers
          that question directly. On iOS it does not, so the networking library
          the app uses falls back to its own default: roughly once a minute,
          while the app is connected, it makes an empty request to a well-known
          Google endpoint and treats the reply as a yes or no. It sends no
          cookies, no body, no account, and nothing about you, but that endpoint
          does see your IP address. This comes from a dependency's default
          behaviour rather than from a feature of the app, and it is listed here
          because it is still a request your phone makes.
        </p>

        <h3>The push token itself</h3>
        <p>
          If, and only if, you grant notification permission, the companion asks
          Expo for a push token. That exchange involves your device's platform
          push token, which is what makes a notification deliverable to this
          phone and nothing else. The app never asks for notification permission
          at launch: the question comes only after you have paired a desktop, or
          when you go looking for it in settings.
        </p>
      </section>

      <section id="pairing">
        <h2>How your phone talks to your desktop</h2>
        <p>
          The companion app is not a client of a service we run. It is a client
          of <em>your</em> computer.
        </p>
        <ul>
          <li>
            <strong>Direct, over a network you control.</strong>
            The phone opens an encrypted WebSocket to your desktop across your
            local network, or across your own Tailscale network if you use one.
            Agent Terminal runs no relay, proxy, or server of its own. If your
            desktop is unreachable, nothing connects, because there is nowhere
            else for the connection to go.
          </li>
          <li>
            <strong>Over Tailscale, if you already use it.</strong>
            While Tailscale is running on your desktop, the desktop asks the
            Tailscale app on the same machine for this computer's Tailscale name
            and addresses, and adds them to the pairing code and to the
            addresses it sends your phone. On Wi-Fi the phone tries your local
            network first. On mobile data it can only use Tailscale, which
            carries the connection through the Tailscale app on your phone.
            Tailscale encrypts that traffic with WireGuard. When it cannot link
            your two devices directly, it passes the encrypted packets through
            its own relay servers, which cannot read them. Agent Terminal sends
            nothing to Tailscale and has no Tailscale account or key of its own.
            Your tailnet is run by Tailscale under
            <a href="https://tailscale.com/privacy-policy" rel="noreferrer"
              >its own privacy policy</a
            >.
          </li>
          <li>
            <strong>You approve every phone.</strong>
            Scanning the code only starts a request. The desktop then shows the
            phone's name, model and network address beside a six digit code, and
            the phone shows the same code. The phone pairs only if you approve
            it on the desktop within a minute. The code is made for that one
            request and never stored. If a second phone tries the same pairing
            code while a request is waiting, both requests are refused.
          </li>
          <li>
            <strong>The desktop shows which tab a phone has open.</strong>
            A connected phone tells the desktop which terminal tab it is
            viewing, and the desktop marks that tab in its own window with the
            phone's name and whether it is online or idle. The desktop holds
            this in memory while the phone is connected. It is not written to
            disk or sent to any other phone.
          </li>
          <li>
            <strong>Pinned, not merely encrypted.</strong>
            Pairing is done by scanning a code shown on your desktop, which
            carries the exact certificate fingerprint of that machine. Both
            companion apps pin that fingerprint in native code and refuse any
            certificate that does not match it byte for byte. Unencrypted
            connections are rejected outright on both platforms.
          </li>
          <li>
            <strong>Revocable immediately.</strong>
            Removing a paired device on the desktop both deletes its record and
            tears down its live connection on the spot.
          </li>
        </ul>
        <p>
          This is why the iOS app tells you, in the permission prompt, that your
          terminal output and keystrokes never leave your network. That remains
          true. Over Tailscale, your tailnet is that network, and anything that
          crosses Tailscale's relays is encrypted end to end. The notification
          text described above is composed separately and is the one thing that
          travels by any other route, only with push switched on.
        </p>
      </section>

      <section id="never">
        <h2>What the apps never do</h2>
        <ul>
          <li>
            No accounts and no sign-in. There is nothing to register for, and no
            email address is collected.
          </li>
          <li>
            No analytics, product telemetry, or usage statistics of any kind.
            There is no Sentry, PostHog, Firebase Analytics, Google Analytics,
            Amplitude, Mixpanel, Segment, Datadog, or anything comparable in any
            of the four apps. The only Google library present at all is Firebase
            Cloud Messaging, which is how an Android phone receives a push
            notification, and it is there for no other purpose.
          </li>
          <li>
            No crash reporting. Crashes are not uploaded anywhere, which also
            means you will have to tell us about them yourself.
          </li>
          <li>
            No advertising, no ad identifiers, and no attribution or
            install-tracking SDKs.
          </li>
          <li>
            No over-the-air code updates in the mobile apps. What you installed
            from the store is what runs.
          </li>
          <li>
            Nothing is sold or shared, because nothing is collected in the first
            place.
          </li>
          <li>
            The desktop does not read your terminal in order to report on it.
            Your agent's output is yours.
          </li>
        </ul>
      </section>

      <section id="retention">
        <h2>Data retention and deletion</h2>
        <p>
          There is no server holding your data, so there is no account to close
          and no export to request. Deletion is entirely in your hands:
          uninstalling the desktop app or clearing its configuration directory
          removes its settings, and revoking a paired device on the desktop
          removes that pairing from both ends. Uninstalling a companion app
          removes its stored device record and its push registration.
        </p>
        <p>
          Push notifications already delivered are handled by Apple and Google
          under their own policies, and the relay is asked to drop any
          notification it could not deliver within ten minutes rather than
          deliver it late.
        </p>
      </section>

      <section id="children">
        <h2>Children</h2>
        <p>
          The apps do not collect data from anyone, including children. They are
          developer tools and are not directed at children.
        </p>
      </section>

      <section id="changes">
        <h2>Changes to this policy</h2>
        <p>
          If this policy changes, the updated version is posted here with a new
          last-updated date. Agent Terminal is open source, so you do not have
          to take this document's word for any of it. Every claim above is
          something you can verify by reading the code.
        </p>
      </section>

      <section id="contact">
        <h2>Contact</h2>
        <p>
          Questions about this policy, or something here that does not match
          what you see in the code? Write to
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>, or open an
          issue on GitHub.
        </p>
        <div class="not-prose mt-6 flex flex-wrap gap-4 text-sm font-medium">
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            class="inline-flex items-center gap-1"
            >Email us <ArrowUpRight size={14} /></a
          ><a
            href="https://github.com/DaniAkash/agent-terminal/issues/new/choose"
            rel="noreferrer"
            class="inline-flex items-center gap-1"
            >Open an issue <ArrowUpRight size={14} /></a
          >
        </div>
      </section>
      <aside
        class="not-prose border-line bg-surface-1 mt-12 rounded-lg border p-5"
      >
        <h2 class="text-fg-1 font-medium">Verify it yourself</h2>
        <p class="text-fg-2 mt-1 text-sm">
          Agent Terminal is MIT licensed and developed in the open. Every claim
          on this page is checkable in the source.
        </p>
        <a
          href="https://github.com/DaniAkash/agent-terminal"
          rel="noreferrer"
          class="text-primary mt-3 inline-flex items-center gap-1 text-sm font-medium hover:underline"
          >Repository <ArrowUpRight size={13} /></a
        >
      </aside>
    </article>
  </div>
</main>
