# Bot check on sign-in (Cloudflare Turnstile): your steps

Built for the **website only**. It is off until a site key is set, and Supabase does not ask for it until you switch it on there.

## Read this first: the iPhone app

**Do not switch captcha on in Supabase while anyone needs to sign in on the iPhone app.** Supabase asks every client for the check, and the app
cannot answer it. That is every build so far, 1.0 (5) and earlier, and builds made from this change too. On those, once captcha is on:

- new sign-in, account creation, password reset and "Play as guest" all fail;
- people already signed in stay signed in.

Why: Cloudflare says Turnstile works only on `http://` and `https://` pages, and the app's pages load from `capacitor://localhost`
([client-side rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/)). Their
[app guidance](https://developers.cloudflare.com/turnstile/get-started/mobile-implementation/) is to load a web page that holds the widget. That
is not built, and nothing here has been tried on a phone. The app therefore does not load the widget at all.

## What is covered

Supabase asks for the check on sign-up (a guest session counts as one), email and password sign-in, password reset, resend, one-time
codes, magic links and single sign-on. The app uses the first three; "Resend Email" is a sign-up. Staying signed in, changing email or
password while signed in, and guest-to-account upgrade are not asked.

Also affected: the scripts in `server/scripts/` that sign in with a password (soak, chaos, probe and database checks) stop working against a
project with captcha on.

## Steps, in this order

1. **Privacy policy first.** Add Cloudflare (bot check at sign-in) to the services the policy names, and publish it.
2. Cloudflare dashboard → **Turnstile** → **Add widget**. A free account is enough. Hostname: `playracehorse.com`. Mode: **Managed**.
3. Copy the **Site Key** and the **Secret Key**. The secret goes only into Supabase (step 6): never into Vercel, a file or a chat.
4. Vercel → the project → **Settings** → **Environment Variables**: `VITE_TURNSTILE_SITE_KEY` = the Site Key, **Production** only. Redeploy.
5. On playracehorse.com, signed out: sign in and sign out once. Everything should look as before (a box appears only if Cloudflare wants a click).
6. Only now, and only if the iPhone section above allows it: Supabase → **Authentication** → **Attack Protection** → **Enable CAPTCHA
   protection**, provider **Turnstile**, paste the Secret Key, **Save**.
7. Straight away, in a private window: sign in, create an account, send a password reset, and (if guest play is on) "Play as guest".
   Any failure: roll back.

Preview deployments and local development are not on the widget's hostname list, so they cannot sign in to a project with captcha on.

## Rollback

1. Supabase → turn **Enable CAPTCHA protection** off. This alone fixes sign-in everywhere, at once.
2. Optional: delete `VITE_TURNSTILE_SITE_KEY` in Vercel and redeploy. The widget is no longer loaded.
