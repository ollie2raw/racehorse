#!/bin/sh
# Reads PUBLIC DNS only (no credentials). Prints PASS/FAIL per record the mail setup needs for playracehorse.com.
# Usage: sh docs/ops/app-store-candidate/scripts/check-mail-dns.sh [domain] [resolver]
D="${1:-playracehorse.com}"; R="${2:-1.1.1.1}"
fails=0
q() { dig +short "$1" "$2" "@$R" 2>/dev/null | sed 's/^"//; s/"$//'; }
ok()   { printf 'PASS  %s\n' "$1"; }
bad()  { printf 'FAIL  %s\n' "$1"; fails=$((fails+1)); }
note() { printf 'NOTE  %s\n' "$1"; }

mx=$(q MX "$D")
for h in mx.zoho.com mx2.zoho.com mx3.zoho.com; do echo "$mx" | grep -q "$h\." && ok "MX $h" || bad "MX $h missing (Zoho US data centre)"; done
[ -n "$mx" ] && echo "$mx" | grep -v . -q 2>/dev/null; echo "$mx" | grep . | grep -qv "zoho" && note "MX also points somewhere that is not Zoho; only one mail setup may be active"

spf=$(q TXT "$D" | grep '^v=spf1')
[ "$(echo "$spf" | grep -c .)" = "1" ] && ok "exactly one SPF record at $D" || bad "SPF records at $D: $(echo "$spf" | grep -c .) (need exactly 1)"
echo "$spf" | grep -q 'include:zohomail.com' && ok "SPF includes zohomail.com" || bad "SPF lacks include:zohomail.com"
q TXT "$D" | grep -q '^zoho-verification=' && ok "zoho-verification TXT present" || bad "zoho-verification TXT missing"
q TXT zmail._domainkey."$D" | grep -q 'v=DKIM1' && ok "Zoho DKIM (zmail._domainkey)" || bad "Zoho DKIM missing (selector zmail; Zoho Admin shows the exact name)"

dm=$(q TXT _dmarc."$D" | grep -c '^v=DMARC1')
[ "$dm" = "1" ] && ok "exactly one DMARC record" || bad "DMARC records at _dmarc.$D: $dm (need exactly 1; several make DMARC invalid and receivers ignore it)"
q TXT _dmarc."$D" | grep -q 'rua=' && ok "DMARC has a rua= report address" || note "no DMARC record with rua= (reports go nowhere)"

q TXT resend._domainkey."$D" | grep -q 'p=' && ok "Resend DKIM (resend._domainkey)" || note "no Resend DKIM; only needed for Supabase auth mail via Resend"
q TXT send."$D" | grep -q 'v=spf1' && ok "send.$D SPF (Resend return-path)" || note "no send.$D SPF"
q MX send."$D" | grep -q 'amazonses' && ok "send.$D MX (Resend bounce handling)" || note "no send.$D MX"

echo; [ "$fails" = "0" ] && echo "ALL REQUIRED RECORDS OK" || echo "$fails required check(s) failed"
exit "$fails"
