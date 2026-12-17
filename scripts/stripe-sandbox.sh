set +x
set -eu
if [[ ! -t 0 ]]; then
	printf '%s\n' 'Use an interactive terminal for the Stripe sandbox.' >&2
	exit 1
fi
IFS= read -rs -p 'Vecklab Stripe sandbox key (hidden): ' key
printf '\n'
if [[ ! "$key" =~ ^(sk|rk)_test_[a-zA-Z0-9]+$ ]]; then
	printf '%s\n' 'A sandbox secret or restricted test key is required.' >&2
	exit 1
fi
export STRIPE_SANDBOX_ENABLED=1
export STRIPE_SANDBOX_SECRET_KEY="$key"
export STRIPE_SANDBOX_ORIGIN=http://localhost:3000
unset key
exec bun run dev --hostname localhost --port 3000
