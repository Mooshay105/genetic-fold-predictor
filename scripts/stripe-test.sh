set +x
set -eu
if [[ ! -t 0 ]]; then
	printf '%s\n' 'Use an interactive terminal for Stripe test mode.' >&2
	exit 1
fi
if [[ -z "${STRIPE_PRO_PRICE_ID:-}" || -z "${STRIPE_USAGE_PRICE_ID:-}" ]]; then
	printf '%s\n' 'Set STRIPE_PRO_PRICE_ID and STRIPE_USAGE_PRICE_ID first (see docs/stripe-setup.md).' >&2
	exit 1
fi
IFS= read -rs -p 'Stripe test secret or restricted key (hidden): ' key
printf '\n'
if [[ ! "$key" =~ ^(sk|rk)_test_[a-zA-Z0-9]+$ ]]; then
	printf '%s\n' 'A test key (sk_test_ or rk_test_) is required.' >&2
	exit 1
fi
export STRIPE_SECRET_KEY="$key"
export STRIPE_RETURN_ORIGIN=http://localhost:3000
unset key
exec bun run dev --hostname localhost --port 3000
