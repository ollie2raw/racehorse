# Measuring LCP on a real device

Written 2026-12-26. There is no CI-enforced LCP and no field LCP yet; the only recorded figure is a throttled lab number (4.05-4.10 s, 2026-12-23, see `docs/perf-budget.md`, section "LCP: what is and is not known"). This page is the repeatable way to get a device figure. Record results in the table at the bottom, with the date and the commit.

## What is being measured
Largest Contentful Paint on the signed-out Home of the production build, cold: first visit, empty cache, no service worker. Report the **median of 5 loads** and the LCP element, not a single run.

## Before you start
* Note the commit the deploy is serving (the app version shown in Settings, or the Vercel deployment's commit) and the date.
* Note the device model, OS version, browser, and the network (Wi-Fi or cellular, and roughly the speed).
* Use a clean state: a private tab, or Safari Settings > Advanced > Website Data cleared for the site. Close other tabs and apps; plug the device in or keep the battery above 50% (low-power mode changes timings).
* Signed out, first-run state. A returning signed-in session loads different content and is a different measurement.
* Orientation: measure portrait and landscape separately; the Home layout differs, and so do the hero preloads (a phone gets none; widths of 769 px and up get one per layout).

## Method A: iPhone Safari, desktop Web Inspector (the real device figure)
1. On the iPhone enable Settings > Safari > Advanced > Web Inspector; on the Mac enable the Develop menu and connect the phone by cable.
2. Open the site in Safari on the phone, then in the Mac's Develop menu choose the phone and the page, and open the Console.
3. Reload cold (clear Website Data first), and when the page has settled read the LCP entry. In the console: `new PerformanceObserver(l=>console.log(l.getEntries().map(e=>[Math.round(e.startTime),e.element&&e.element.tagName,e.url])),).observe({type:'largest-contentful-paint',buffered:true})`. Read the last entry printed. Safari's support for the LCP entry depends on the OS version; if the observer prints nothing, say so in the notes and use Method B or C instead of guessing.
4. Write down the time in ms, the element tag, and the image URL if any. Repeat 5 times with a cold start each time.

## Method B: Android Chrome, remote debugging
1. Enable USB debugging, open `chrome://inspect` on the desktop Chrome, and inspect the page.
2. Run the Lighthouse panel in Mobile mode on **the device's own network** (do not add emulated throttling on top of a real phone), or use the Performance panel's Web Vitals lane and read the LCP marker and its element.
3. Five cold loads, median.

## Method C: lab, on your own machine (for comparison only, not the device figure)
Chrome DevTools, Performance panel, device toolbar at 390 px wide, CPU 4x slowdown, network Slow 4G, "Disable cache" on; the Web Vitals lane shows LCP and its element. Run against a local production build (`npm run build --prefix client`, then `npm run preview --prefix client`), or against the deployed site only by someone allowed to reach it. Label every number "lab" and give the profile.

## What to record
| Date | Commit | Device and OS | Browser | Network | Orientation | LCP median of 5 (ms) | LCP element | Notes |
|---|---|---|---|---|---|---|---|---|
| (none yet) | | | | | | | | |

## Reading the result
* If the LCP element is a hero image on a wide layout, check in the network panel that the preload fired (a `Preload` initiator, high priority) and that only the one file for that width was fetched.
* If the element is text, the image preloads are not the lever; look at font load (the two preloaded faces) and the entry bytes (`docs/perf-budget.md`, cold-load row).
* A good figure is under 2.5 s (Google's "good" line); it is a reference, not a launch gate. `docs/LAUNCH_V1.md` decides what blocks launch.
