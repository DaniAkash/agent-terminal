# Companion app

The companion app for iOS and Android follows your desktop's projects and tabs. Open a tab on the phone to watch its terminal live and type into it, see which agents are running or waiting, and get a notification when one needs you and you are away from your desk. Each session carries the same icon as on the desktop: the agent's mark, or the logo of the program the tab is running. It is in testing now and coming to the App Store and Google Play.

The phone talks to your desktop directly. There is no Agent Terminal server in between. Terminal output travels only between your phone and your desktop, over your local network or your own Tailscale network.

## Pair a phone

1. On the desktop, click the companion button in the status bar. The dialog shows a QR code.
2. In the phone app, scan it.
3. The phone shows a six digit code, and the desktop asks whether that phone may pair, showing the same code.
4. Check the codes match, then choose **Approve** on the desktop. If they do not match, choose **Decline**.

A request that nobody answers runs out after a short countdown, and the desktop shows a fresh QR code. If two phones try the same code at the same moment, neither is paired and both are asked to scan a new one. Older phone app versions show no code; approve those only if you just scanned the QR yourself.

## Use it away from home with Tailscale

On the same Wi-Fi as your desktop, the phone connects over your local network and needs nothing else. To reach the desktop from anywhere else, on mobile data or another Wi-Fi, use [Tailscale](https://tailscale.com), which links your own devices into a private network called a tailnet.

### What you need

- Tailscale running on the desktop. The Tailscale app for macOS and the `tailscale` command on macOS or Linux both work.
- The Tailscale app on your phone, signed in to the same tailnet and switched on.

MagicDNS is optional. With it, the phone uses the desktop's Tailscale name, such as `desk.tail1234.ts.net`. Without it, the phone uses the desktop's Tailscale address.

### Set it up

1. Start Tailscale on the desktop.
2. Open the companion dialog. Under the QR code it says **Reachable over Tailscale**, followed by the desktop's Tailscale name when MagicDNS is on.
3. Pair the phone as usual.

A phone you paired before turning on Tailscale does not need to pair again. Each time the phone connects, the desktop sends the addresses it can be reached on, including its Tailscale ones. Connect once on your Wi-Fi after starting Tailscale, and the phone can use the Tailscale route from then on.

### How the phone picks a route

On Wi-Fi, the phone tries your local network first and Tailscale last. On mobile data it goes straight to Tailscale. When it is connected over Tailscale and your desktop turns up on the local network, for example when you get home, it moves to the local route on its own. It switches again whenever the network changes.

Every route is encrypted, and the phone checks it is talking to the same desktop it paired with on each one.

### If it does not connect

- Check that Tailscale is on in both places, signed in to the same tailnet. On a phone, the Tailscale app has to be switched on, not only installed.
- The desktop offers Tailscale only while Tailscale is running and connected. If the companion dialog does not say **Reachable over Tailscale**, start Tailscale and open the dialog again.
- When the phone can reach the desktop on neither route, the tab says it can't reach the desktop on Wi-Fi or Tailscale. It reconnects by itself once the network changes.

Agent Terminal sends nothing to Tailscale. The Tailscale apps on your devices carry the connection. The [privacy policy](https://agent-terminal.org/privacy#pairing) covers what travels between your phone and your desktop.

## See where a phone is

When a paired phone has a tab open, the desktop shows a phone icon on that tab's row in the sidebar and in the status bar. Hover it for the phone's name and whether it is **Online** or **Idle**. The companion dialog lists each paired phone and the tab it is on.

## Revoke a phone

The companion dialog lists every paired device. Revoke one there and it disconnects at once; the phone shows that access was revoked on the desktop. To use it again, pair it with a new code.

## Notifications

The phone can buzz when an agent needs you, but only for notifications you missed at the desktop. See [Phone notifications](push-notifications.md) for how that is decided and how to change the wait.

The companion's source is in [`apps/companion`](/apps/companion) in the repository.
