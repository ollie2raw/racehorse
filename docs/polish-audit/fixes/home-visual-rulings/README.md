# Home visual rulings (owner, 2026-12-26)

Before/after JPEGs of signed-out Home, desktop-class web 1280x800 (downscaled to 1100 px wide to stay under 60 kB), phone 390x844
(shows the phone bottom tab bar) and native landscape 844x390 (`.rh-native`).

- Daily Fritz and Puzzle Rush cards are equal width again (before: 1.3 : 1).
- The bottom mode bars (Home mode row on wide screens, phone tab bar on 390) give each destination its own accent; hover, focus and the
  current tab glow (inset shadow, no gradient).
- The top nav accent follows the mode (Daily Fritz gold, Puzzle Rush blue, others by area). Not shown in these images.

The 844x390 AFTER image shows the Single Player tab focused (glow). Captured with a signed-out dev build; before = origin/main, after = this branch.
- 1280 and 1920 AFTER images show the Puzzle Rush card with the crop fitted inside its (now wider) art box (`background-size: contain`, right aligned).
