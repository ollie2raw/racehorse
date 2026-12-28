# Computed styles before and after (hero text, bar indicators)

## text-shadow / filter on hero heading, description and button (before)
40

```
## out 1280x800
.daily-fritz-card-container h2: text-shadow=rgba(0, 0, 0, 0.48) 0px 1px 2px, rgba(0, 0, 0, 0.3) 0px 2px 14px filter=none
.daily-fritz-card-container p: text-shadow=rgba(0, 0, 0, 0.45) 0px 1px 1px, rgba(0, 0, 0, 0.28) 0px 2px 10px filter=none
.daily-fritz-card-container .home-card-action: text-shadow=none filter=none
.daily-puzzle-card-container h2: text-shadow=rgba(0, 0, 0, 0.48) 0px 1px 2px, rgba(0, 0, 0, 0.3) 0px 2px 14px filter=none
.daily-puzzle-card-container p: text-shadow=rgba(0, 0, 0, 0.45) 0px 1px 1px, rgba(0, 0, 0, 0.28) 0px 2px 10px filter=none
.daily-puzzle-card-container .home-card-action: text-shadow=none filter=none
```

## after (every row is none/none)
```
## out 1280x800
.daily-fritz-card-container h2: text-shadow=none filter=none
.daily-fritz-card-container p: text-shadow=none filter=none
.daily-fritz-card-container .home-card-action: text-shadow=none filter=none
.daily-puzzle-card-container h2: text-shadow=none filter=none
.daily-puzzle-card-container p: text-shadow=none filter=none
.daily-puzzle-card-container .home-card-action: text-shadow=none filter=none
```

non-none rows after: 0

## Bar indicator, before
```
phone default tab#1: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | before h=auto | tab shadow=none bg=rgba(0, 0, 0, 0)
phone hover tab#1: after h=4px bg=rgb(175, 92, 254) shadow=none | before h=auto | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686275 0.360784 0.996078 / 0.28) 0px -18px 20px -14px inset bg=rgba(0, 0, 0, 0)
phone active tab#0: after h=4px bg=rgb(60, 131, 247) shadow=none | before h=2px | tab shadow=rgb(60, 131, 247) 0px -3px 0px 0px inset, color(srgb 0.235294 0.513726 0.968627 / 0.28) 0px -18px 20px -14px inset bg=rgba(0, 0, 0, 0)
phone active-hover tab#0: after h=4px bg=rgb(60, 131, 247) shadow=none | before h=2px | tab shadow=rgb(60, 131, 247) 0px -3px 0px 0px inset, color(srgb 0.235294 0.513726 0.968627 / 0.28) 0px -18px 20px -14px inset bg=rgba(0, 0, 0, 0)
row 1280x800 default: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=none bg=rgba(0, 0, 0, 0) outline=none 3px
row 1280x800 hover: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(255, 255, 255, 0.024) outline=none 3px
row 1280x800 focus: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(0, 0, 0, 0) outline=solid 2px
row 1280x800 pressed: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(255, 255, 255, 0.04) outline=none 3px
row 844x390 default: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=none bg=rgba(0, 0, 0, 0) outline=none 3px
row 844x390 hover: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(255, 255, 255, 0.024) outline=none 3px
row 844x390 focus: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(0, 0, 0, 0) outline=solid 2px
row 844x390 pressed: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=rgb(175, 92, 254) 0px -3px 0px 0px inset, color(srgb 0.686274 0.360784 0.996078 / 0.6) 0px -18px 20px -14px inset bg=rgba(255, 255, 255, 0.04) outline=none 3px
```
## Bar indicator, after
```
phone default tab#1: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | before h=auto | tab shadow=none bg=rgba(0, 0, 0, 0)
phone hover tab#1: after h=2px bg=rgb(175, 92, 254) shadow=none | before h=auto | tab shadow=none bg=color(srgb 0.686275 0.360784 0.996078 / 0.06)
phone active tab#0: after h=2px bg=rgb(60, 131, 247) shadow=none | before h=2px | tab shadow=none bg=color(srgb 0.235294 0.513726 0.968627 / 0.09)
phone active-hover tab#0: after h=2px bg=rgb(60, 131, 247) shadow=none | before h=2px | tab shadow=none bg=color(srgb 0.235294 0.513726 0.968627 / 0.09)
row 1280x800 default: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=none bg=rgba(0, 0, 0, 0) outline=none 3px
row 1280x800 hover: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(255, 255, 255, 0.024) outline=none 3px
row 1280x800 focus: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(0, 0, 0, 0) outline=solid 2px
row 1280x800 pressed: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(255, 255, 255, 0.04) outline=none 3px
row 844x390 default: after h=4px bg=rgb(175, 92, 254) shadow=color(srgb 0.686275 0.360784 0.996078 / 0.55) 0px 0px 10px 0px | tab shadow=none bg=rgba(0, 0, 0, 0) outline=none 3px
row 844x390 hover: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(255, 255, 255, 0.024) outline=none 3px
row 844x390 focus: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(0, 0, 0, 0) outline=solid 2px
row 844x390 pressed: after h=2px bg=rgb(175, 92, 254) shadow=none | tab shadow=none bg=rgba(255, 255, 255, 0.04) outline=none 3px
```
