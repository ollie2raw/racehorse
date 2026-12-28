# Short native screens: How to Play note and Fritz setup (Tier B, PR #896)

Local Chromium captures with the `rh-native` class set after load, at the two short iPhone landscape sizes
(874x402 for the 6.3in phones, 844x390 for the 16e), plus 812x375 and 667x375 (no notch, the tightest supported landscape). 896x414, 926x428 and 932x430 are covered by the spec, not by pictures. Before is origin/main CSS, after is this PR. The 6.9in
size (956x440) is unchanged and is covered by an assertion in `client/e2e/native-short-screens-howto-fritzsetup.spec.ts`,
not by a picture.

| File | What it shows |
| --- | --- |
| `before-how-to-play-874x402.jpg`, `before-how-to-play-844x390.jpg` | Step 1 momentum note cut off mid-sentence above the Takeaway |
| `after-how-to-play-874x402.jpg`, `after-how-to-play-844x390.jpg` | The whole note visible, ending above the Takeaway |
| `before-fritz-setup-874x402.jpg`, `before-fritz-setup-844x390.jpg` | The opponent blurb running across the robot's helmet and hand |
| `after-fritz-setup-874x402.jpg`, `after-fritz-setup-844x390.jpg` | Eyebrow, name and blurb all end at least 8px before the art |
| `before-how-to-play-812x375.jpg`, `after-how-to-play-812x375.jpg` | Step 1 at 812x375 (notched, side safe area 59px) |
| `before-fritz-setup-812x375.jpg`, `after-fritz-setup-812x375.jpg` | Fritz setup at 812x375 |
| `before-how-to-play-667x375.jpg`, `after-how-to-play-667x375.jpg` | Step 1 at 667x375 with no side safe area |
| `before-fritz-setup-667x375.jpg`, `after-fritz-setup-667x375.jpg` | Fritz setup at 667x375 |
| `before-how-to-play-step4-667x375.jpg`, `after-how-to-play-step4-667x375.jpg` | Step 4: the copy was cut off after the second bullet before; now only the last bullet's last line is cut and the region scrolls. The clipped "10" on the right-hand card is the same in both (not part of this change) |

The Fritz geometry is asserted from the image pixels (the art's left edge in the rows each text line occupies), not
from these pictures. These are local captures, not device captures.
