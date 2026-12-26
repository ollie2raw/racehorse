# Short native screens: How to Play note and Fritz setup (Tier B, PR #896)

Local Chromium captures with the `rh-native` class set after load, at the two short iPhone landscape sizes
(874x402 for the 6.3in phones, 844x390 for the 16e). Before is origin/main CSS, after is this PR. The 6.9in
size (956x440) is unchanged and is covered by an assertion in `client/e2e/native-short-screens-howto-fritzsetup.spec.ts`,
not by a picture.

| File | What it shows |
| --- | --- |
| `before-how-to-play-874x402.jpg`, `before-how-to-play-844x390.jpg` | Step 1 momentum note cut off mid-sentence above the Takeaway |
| `after-how-to-play-874x402.jpg`, `after-how-to-play-844x390.jpg` | The whole note visible, ending above the Takeaway |
| `before-fritz-setup-874x402.jpg`, `before-fritz-setup-844x390.jpg` | The opponent blurb running across the robot's helmet and hand |
| `after-fritz-setup-874x402.jpg`, `after-fritz-setup-844x390.jpg` | Eyebrow, name and blurb all end at least 8px before the art |

The Fritz geometry is asserted from the image pixels (the art's left edge in the rows each text line occupies), not
from these pictures. These are local captures, not device captures.
