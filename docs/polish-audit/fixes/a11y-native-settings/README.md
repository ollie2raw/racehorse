# a11y-native-settings

Settings under `.rh-native` landscape: the section buttons (Save username, Change email, Update password, Delete account) and the toggles
were 28px tall; they are now 44px (`var(--touch-min)`). Same copy and colours. The one-field cards (handle, email) do not grow; the Preferences card can grow by more than 16px (two toggle rows), and the page scrolls to reach the last control.

- `before-844x390.jpg`, `after-844x390.jpg`
- `before-667x375.jpg`, `after-667x375.jpg`

Captured with the dev e2e sign-in and `.rh-native` set after load (Chromium, 45% JPEG).
