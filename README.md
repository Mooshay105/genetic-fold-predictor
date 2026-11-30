# Genetic Fold Predictor

This site started as a school project for my 56DIGI class at Ao Tawhiti
as a simple "Pick The AI Image" site, but I was told that it needed to
be useful in the real world, so I pivoted to this: a website that
predicts how proteins fold. Then I got so proud of what I had made, I
wanted to publish it.

**Live site:** [genetic-fold-predictor.malcolmjh.com](https://genetic-fold-predictor.malcolmjh.com)

## Tech Stack

- **Framework:** Next.js
- **Styling:** Tailwind CSS
- **Protein Folding:** Boltz-2 or OpenFold3 (via NVIDIA Cloud)
- **Self-hosted folding:** [fold-server](server/README.md), a small CLI that
  queues jobs too big for NVIDIA's API and runs Boltz-2 on your own machine
- **Accounts:** Clerk. Organizations share their fold servers with members,
  and organization admins manage the servers from the organization settings
  (`/organization/fold-servers`)

## License

[GPL 3.0](/LICENCE.md)

## Acknowledgements

See [Credits Page](https://genetic-fold-predictor.malcolmjh.com/credits)
