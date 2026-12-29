# Companion app

The companion app for iOS and Android follows your desktop's projects and tabs. Open a tab on the phone to watch its terminal live and type into it, see which agents are running or waiting, and get a notification when one needs you and you are away from your desk. It is in testing now and coming to the App Store and Google Play.

The phone talks to your desktop directly. There is no Agent Terminal server in between, and terminal output never leaves your own network.

## Pair a phone

1. On the desktop, click the companion button in the status bar. The dialog shows a QR code.
2. In the phone app, scan it.
3. The phone shows a six digit code, and the desktop asks whether that phone may pair, showing the same code.
4. Check the codes match, then choose **Approve** on the desktop. If they do not match, choose **Decline**.

A request that nobody answers runs out after a short countdown, and the desktop shows a fresh QR code. If two phones try the same code at the same moment, neither is paired and both are asked to scan a new one. Older phone app versions show no code; approve those only if you just scanned the QR yourself.

## Wi-Fi and Tailscale

On the same Wi-Fi network, the phone reaches the desktop over your local network. If the desktop is on a [Tailscale](https://tailscale.com) network, the pairing dialog says **Reachable over Tailscale**, and the phone can pair and reconnect over your tailnet from anywhere the phone is also signed in to Tailscale.

The phone picks the best route on its own and switches when the network changes. When it can reach the desktop on neither, it says so and reconnects once a route comes back.

## See where a phone is

When a paired phone has a tab open, the desktop shows a phone icon on that tab's row in the sidebar and in the status bar. Hover it for the phone's name and whether it is **Online** or **Idle**. The companion dialog lists each paired phone and the tab it is on.

## Revoke a phone

The companion dialog lists every paired device. Revoke one there and it disconnects at once; the phone shows that access was revoked on the desktop. To use it again, pair it with a new code.

## Notifications

The phone can buzz when an agent needs you, but only for notifications you missed at the desktop. See [Phone notifications](push-notifications.md) for how that is decided and how to change the wait.

The companion's source is in [`apps/companion`](../apps/companion) in the repository.
