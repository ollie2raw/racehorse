# Fritz and Ghost setup on short native landscape (before / after)

Native (`.rh-native`) landscape, signed out, JPEG quality 55. Before = origin/main 544a5c72, after = this branch.

- `*-fritz-setup-956x440.jpg`: 6.9in (App Store size). Before: the blurb "Pick a tier and" ran over the robot's helmet (worst line 66.5 px over the art). After: the text column clears the art by about 25 px.
- `*-ghost-setup-844x390.jpg`, `-667x375.jpg`, `-932x430.jpg`: Ghost card. Before: the name and blurb ran over the ghost's hood and flames (28 to 43 px over). After: narrower text column, 11px blurb, art shifted right.

Measured with `client/e2e/native-short-screens-howto-fritzsetup.spec.ts` (gap from image pixels per text line; the spec asserts at least 8 px).
