# Worst-pixel contrast after the change (text hidden, pixels behind each text's own box sampled; large text 3:1, small text 4.5:1)

Method: as in ../home-dec15-restore/contrast.md, with one correction (review nit): semi-transparent text colours (rgba white at 0.6 and 0.85) are composited over each sampled backdrop pixel before the ratio is taken; the first version of this table dropped the alpha and overstated them (about 18:1). Text-shadow is switched off by the method, so removing the shadows changes no measured pixel. Every row passes; the quiet secondary links and Not now buttons measure about 7.2:1 (colour `--text-secondary`, 0.6 white) and the card copy about 13.5:1.

## Hero cards (signed out and signed in)

| Surface | Text | State/role | Size | Colour | Worst-pixel contrast | Result |
|---|---|---|---|---|---|---|
| Fritz out 1280x800 | Daily Fritz | rest | 43.52px | rgb(243, 196, 100) | 8.69 | pass (large) |
| Fritz out 1280x800 | Best of 3 series. Same d | rest | 18px | rgb(196, 193, 204) | 7.37 | pass (small) |
| Fritz out 1280x800 | Play as guest› | rest | 14px | rgb(242, 238, 231) | 17.03 | pass (small) |
| Rush out 1280x800 | Puzzle Rush | rest | 43.52px | rgb(60, 131, 247) | 4.12 | pass (large) |
| Rush out 1280x800 | Beat the clock. Solve as | rest | 18px | rgb(196, 193, 204) | 7.16 | pass (small) |
| Rush out 1280x800 | Play› | rest | 14px | rgb(242, 238, 231) | 17.34 | pass (small) |
| Fritz out 1440x900 | Daily Fritz | rest | 44px | rgb(243, 196, 100) | 8.90 | pass (large) |
| Fritz out 1440x900 | Best of 3 series. Same d | rest | 18px | rgb(196, 193, 204) | 7.35 | pass (small) |
| Fritz out 1440x900 | Play as guest› | rest | 14px | rgb(242, 238, 231) | 17.23 | pass (small) |
| Rush out 1440x900 | Puzzle Rush | rest | 44px | rgb(60, 131, 247) | 4.94 | pass (large) |
| Rush out 1440x900 | Beat the clock. Solve as | rest | 18px | rgb(196, 193, 204) | 10.96 | pass (small) |
| Rush out 1440x900 | Play› | rest | 14px | rgb(242, 238, 231) | 17.44 | pass (small) |
| Fritz out 390x844 | Daily Fritz | rest | 26px | rgb(243, 196, 100) | 11.87 | pass (large) |
| Fritz out 390x844 | Best of 3 series. Same d | rest | 14px | rgb(201, 209, 223) | 10.55 | pass (small) |
| Fritz out 390x844 | Play as guest› | rest | 15px | rgb(26, 18, 6) | 8.60 | pass (small) |
| Rush out 390x844 | Puzzle Rush | rest | 26px | rgb(60, 131, 247) | 5.32 | pass (large) |
| Rush out 390x844 | Beat the clock. Solve as | rest | 14px | rgb(201, 209, 223) | 12.57 | pass (small) |
| Rush out 390x844 | Play› | rest | 15px | rgb(95, 224, 255) | 12.31 | pass (small) |
| Fritz out 844x390 | Daily Fritz | rest | 30px | rgb(231, 182, 74) | 10.36 | pass (large) |
| Fritz out 844x390 | Play as guest› | rest | 13px | rgb(242, 238, 231) | 16.82 | pass (small) |
| Rush out 844x390 | Puzzle Rush | rest | 30px | rgb(88, 166, 255) | 7.70 | pass (large) |
| Rush out 844x390 | Play› | rest | 13px | rgb(242, 238, 231) | 15.06 | pass (small) |
| Fritz out 667x375 | Daily Fritz | rest | 30px | rgb(231, 182, 74) | 10.36 | pass (large) |
| Fritz out 667x375 | Play as guest› | rest | 13px | rgb(242, 238, 231) | 15.56 | pass (small) |
| Rush out 667x375 | Puzzle Rush | rest | 30px | rgb(88, 166, 255) | 7.67 | pass (large) |
| Rush out 667x375 | Play› | rest | 13px | rgb(242, 238, 231) | 16.10 | pass (small) |
| Fritz in 1280x800 | Daily Fritz | rest | 43.52px | rgb(243, 196, 100) | 7.62 | pass (large) |
| Fritz in 1280x800 | Best of 3 series. Same d | rest | 18px | rgb(196, 193, 204) | 7.28 | pass (small) |
| Fritz in 1280x800 | Play› | rest | 14px | rgb(242, 238, 231) | 17.03 | pass (small) |
| Rush in 1280x800 | Puzzle Rush | rest | 43.52px | rgb(60, 131, 247) | 4.18 | pass (large) |
| Rush in 1280x800 | Beat the clock. Solve as | rest | 18px | rgb(196, 193, 204) | 7.16 | pass (small) |
| Rush in 1280x800 | Play› | rest | 14px | rgb(242, 238, 231) | 17.34 | pass (small) |
| Fritz in 1440x900 | Daily Fritz | rest | 44px | rgb(243, 196, 100) | 8.65 | pass (large) |
| Fritz in 1440x900 | Best of 3 series. Same d | rest | 18px | rgb(196, 193, 204) | 7.76 | pass (small) |
| Fritz in 1440x900 | Play› | rest | 14px | rgb(242, 238, 231) | 17.02 | pass (small) |
| Rush in 1440x900 | Puzzle Rush | rest | 44px | rgb(60, 131, 247) | 4.99 | pass (large) |
| Rush in 1440x900 | Beat the clock. Solve as | rest | 18px | rgb(196, 193, 204) | 8.44 | pass (small) |
| Rush in 1440x900 | Play› | rest | 14px | rgb(242, 238, 231) | 17.44 | pass (small) |
| Fritz in 390x844 | Daily Fritz | rest | 26px | rgb(243, 196, 100) | 11.87 | pass (large) |
| Fritz in 390x844 | Best of 3 series. Same d | rest | 14px | rgb(201, 209, 223) | 10.54 | pass (small) |
| Fritz in 390x844 | Play› | rest | 15px | rgb(26, 18, 6) | 8.60 | pass (small) |
| Rush in 390x844 | Puzzle Rush | rest | 26px | rgb(60, 131, 247) | 5.32 | pass (large) |
| Rush in 390x844 | Beat the clock. Solve as | rest | 14px | rgb(201, 209, 223) | 12.57 | pass (small) |
| Rush in 390x844 | Play› | rest | 15px | rgb(95, 224, 255) | 12.31 | pass (small) |
| Fritz in 844x390 | Daily Fritz | rest | 30px | rgb(231, 182, 74) | 10.36 | pass (large) |
| Fritz in 844x390 | Play› | rest | 13px | rgb(242, 238, 231) | 16.82 | pass (small) |
| Rush in 844x390 | Puzzle Rush | rest | 30px | rgb(88, 166, 255) | 7.70 | pass (large) |
| Rush in 844x390 | Play› | rest | 13px | rgb(242, 238, 231) | 15.28 | pass (small) |
| Fritz in 667x375 | Daily Fritz | rest | 30px | rgb(231, 182, 74) | 10.36 | pass (large) |
| Fritz in 667x375 | Play› | rest | 13px | rgb(242, 238, 231) | 16.37 | pass (small) |
| Rush in 667x375 | Puzzle Rush | rest | 30px | rgb(88, 166, 255) | 7.61 | pass (large) |
| Rush in 667x375 | Play› | rest | 13px | rgb(242, 238, 231) | 16.83 | pass (small) |

## Guided entry (signed out)

| Surface | Text | State/role | Size | Colour | Worst-pixel contrast | Result |
|---|---|---|---|---|---|---|
| guided 1280x800 | New here? Play the guide | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| guided 1280x800 | or read How to Play firs | secondary | 13px | rgba(255, 255, 255, 0.6) | 7.19 | pass (small) |
| guided 390x844 | New here? Play the guide | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| guided 390x844 | or read How to Play firs | secondary | 13px | rgba(255, 255, 255, 0.6) | 7.20 | pass (small) |
| guided 844x390 | New here? Play the guide | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| guided 844x390 | or read How to Play firs | secondary | 12px | rgba(255, 255, 255, 0.6) | 7.15 | pass (small) |
| guided 667x375 | New here? Play the guide | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| guided 667x375 | or read How to Play firs | secondary | 12px | rgba(255, 255, 255, 0.6) | 7.15 | pass (small) |

## Signed-in new-player cards (welcome, first regular game)

| Surface | Text | State/role | Size | Colour | Worst-pixel contrast | Result |
|---|---|---|---|---|---|---|
| welcome card 1280x800 | Play your guided first m | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| welcome card 1280x800 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.19 | pass (small) |
| welcome card 1280x800 | One coached game against | copy | 15px | rgba(255, 255, 255, 0.85) | 13.52 | pass (small) |
| welcome card 390x844 | Play your guided first m | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| welcome card 390x844 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.21 | pass (small) |
| welcome card 390x844 | One coached game against | copy | 14px | rgba(255, 255, 255, 0.85) | 13.53 | pass (small) |
| welcome card 844x390 | Play your guided first m | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| welcome card 844x390 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.20 | pass (small) |
| welcome card 844x390 | One coached game against | copy | 13px | rgba(255, 255, 255, 0.85) | 13.35 | pass (small) |
| regular card 1280x800 | Play Fritz | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| regular card 1280x800 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.19 | pass (small) |
| regular card 1280x800 | Same Fritz you just beat | copy | 15px | rgba(255, 255, 255, 0.85) | 13.60 | pass (small) |
| regular card 390x844 | Play Fritz | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| regular card 390x844 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.18 | pass (small) |
| regular card 390x844 | Same Fritz you just beat | copy | 14px | rgba(255, 255, 255, 0.85) | 13.69 | pass (small) |
| regular card 844x390 | Play Fritz | primary | 14px | rgb(4, 7, 12) | 11.58 | pass (small) |
| regular card 844x390 | Not now | secondary | 14px | rgba(255, 255, 255, 0.6) | 7.20 | pass (small) |
| regular card 844x390 | Same Fritz you just beat | copy | 13px | rgba(255, 255, 255, 0.85) | 13.35 | pass (small) |

## Bars by state (phone bar: default, hover, active, active+hover; Home row: default, hover, focus, pressed)

| Surface | Text | State/role | Size | Colour | Worst-pixel contrast | Result |
|---|---|---|---|---|---|---|
| phone bar 390x844 | Solo | default | 12px | rgb(175, 92, 254) | 5.27 | pass (small) |
| phone bar 390x844 | Tourny | default | 12px | rgb(231, 182, 74) | 9.84 | pass (small) |
| phone bar 390x844 | Social | default | 12px | rgb(248, 250, 252) | 17.50 | pass (small) |
| phone bar 390x844 | Learn | default | 12px | rgb(74, 222, 128) | 10.54 | pass (small) |
| phone bar 390x844 | Solo | hover | 12px | rgb(175, 92, 254) | 5.33 | pass (small) |
| phone bar 390x844 | Multi | active | 12px | rgb(60, 131, 247) | 5.17 | pass (small) |
| phone bar 390x844 | Multi | active-hover | 12px | rgb(60, 131, 247) | 4.95 | pass (small) |
| Home row 1280x800 | Multiplayer | default | 19px | rgb(60, 131, 247) | 5.42 | pass (large) |
| Home row 1280x800 | Single Player | default | 19px | rgb(175, 92, 254) | 5.42 | pass (large) |
| Home row 1280x800 | Tournament | default | 19px | rgb(231, 182, 74) | 10.49 | pass (large) |
| Home row 1280x800 | Social | default | 19px | rgb(248, 250, 252) | 18.81 | pass (large) |
| Home row 1280x800 | Learn | default | 19px | rgb(74, 222, 128) | 11.30 | pass (large) |
| Home row 1280x800 | Single Player | hover | 19px | rgb(175, 92, 254) | 5.20 | pass (large) |
| Home row 1280x800 | Single Player | focus | 19px | rgb(175, 92, 254) | 5.42 | pass (large) |
| Home row 1280x800 | Single Player | pressed | 19px | rgb(175, 92, 254) | 5.04 | pass (large) |
| Home row 844x390 | Multiplayer | default | 16px | rgb(60, 131, 247) | 5.42 | pass (small) |
| Home row 844x390 | Single Player | default | 16px | rgb(175, 92, 254) | 5.42 | pass (small) |
| Home row 844x390 | Tournament | default | 16px | rgb(231, 182, 74) | 10.49 | pass (small) |
| Home row 844x390 | Social | default | 16px | rgb(248, 250, 252) | 18.81 | pass (small) |
| Home row 844x390 | Learn | default | 16px | rgb(74, 222, 128) | 11.30 | pass (small) |
| Home row 844x390 | Single Player | hover | 16px | rgb(175, 92, 254) | 5.20 | pass (small) |
| Home row 844x390 | Single Player | focus | 16px | rgb(175, 92, 254) | 5.42 | pass (small) |
| Home row 844x390 | Single Player | pressed | 16px | rgb(175, 92, 254) | 5.04 | pass (small) |
