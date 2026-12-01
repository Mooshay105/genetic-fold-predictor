# Genetic Fold Predictor

This site started as a school project for my 56DIGI class at Ao Tawhiti
as a simple "Pick The AI Image" site, but I was told that it needed to
be useful in the real world, so I pivoted to this: a website that
predicts how proteins fold. Then I got so proud of what I had made, I
wanted to publish it.

**Live site:** [genetic-fold-predictor.malcolmjh.com](https://genetic-fold-predictor.malcolmjh.com)
**Docs:** [genetic-fold-predictor.malcolmjh.com/docs](https://genetic-fold-predictor.malcolmjh.com/docs)

## Tech Stack

- **Framework:** Next.js 16 + React 19
- **Styling:** Tailwind CSS 4
- **Cloud Folding & Design (NVIDIA BioNeMo):** Boltz-2, OpenFold3, NVIDIA MSA Search, RFdiffusion, ProteinMPNN, and RFD4-Proteina
- **Self-hosted Multi-Engine Folding:** [fold-server](server/README.md), a small CLI that queues jobs on your own machine and runs Boltz-2, Boltz-1, Chai-1, Protenix, OpenFold3, ESMFold, and local AlphaFold3 (with automatic isolated-venv installation during install and update)
- **Accounts:** Clerk. Organizations share their fold servers with members, and organization admins manage the servers from Settings > Fold servers

## License

[GPL 3.0](/LICENCE.md)

## Acknowledgements

See [Credits Page](https://genetic-fold-predictor.malcolmjh.com/credits)
