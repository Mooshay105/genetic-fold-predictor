# Model licences and managed versions

## Phase 5 review

The pins apply to new managed environments. The Docker and Apptainer images include only Boltz and its PyTorch runtime. Both use the same pins as the managed installer. The compiled installer supplies the other pins if those engines are requested later. The Docker recipe uses Ubuntu 22.04's default Python and matching venv package so that `python3` and its venv refer to the same interpreter.

| Managed package | PyTorch | Selection and source |
| --- | --- | --- |
| [boltz 2.2.1](https://pypi.org/project/boltz/2.2.1/) | [2.6.0](https://pypi.org/project/torch/2.6.0/) | One [MIT release](https://github.com/jwohlwend/boltz/tree/v2.2.1) covers both model generations. Its torch minimum is 2.2, so it can share the Chai version. |
| [chai_lab 0.6.1](https://pypi.org/project/chai_lab/0.6.1/) | 2.6.0 | [Apache 2.0 for source and weights](https://github.com/chaidiscovery/chai-lab/tree/v0.6.1). Its torch range is at least 2.3.1 and below 2.7. |
| [protenix 1.1.0](https://pypi.org/project/protenix/1.1.0/) | [2.7.1](https://pypi.org/project/torch/2.7.1/) | [This v1 release](https://github.com/bytedance/Protenix/tree/v1.1.0) explicitly covers code and weights under Apache 2.0 and requires exactly this torch version. v2 has [separate terms](https://github.com/bytedance/Protenix). The runner rejects unknown versions and other major versions. |
| [openfold3 0.5.1](https://pypi.org/project/openfold3/0.5.1/) | [2.9.1](https://pypi.org/project/torch/2.9.1/) | [0.5.1](https://github.com/aqlaboratory/openfold-3/releases/tag/0.5.1) corrects the OpenBind parameter download name. Its metadata allows torch 2.9.1, a patch release with Python 3.12 and 3.13 wheels. |
| [transformers 4.57.6](https://pypi.org/project/transformers/4.57.6/) | 2.9.1 | Retains the [v4 ESM implementation](https://github.com/huggingface/transformers/tree/v4.57.6/src/transformers/models/esm) used by the wrapper. The same torch release covers this environment's Python 3.11–3.13 range. |

Only direct packages are pinned. Transitive versions can change. Already installed commands, explicitly supplied executables and legacy wrappers remain operator-managed. Review them separately when upgrading.

## Weights and attribution

- The ESMFold wrapper uses the MIT [facebook/esmfold_v1 snapshot](https://huggingface.co/facebook/esmfold_v1/tree/75a3841ee059df2bf4d56688166c8fb459ddd97a) at `75a3841ee059df2bf4d56688166c8fb459ddd97a` so model and configuration resolve together.
- The [Boltz CLI](https://github.com/jwohlwend/boltz/blob/v2.2.1/src/boltz/main.py) normally tries a gateway for missing checkpoints. Fold-server prepares the local cache from immutable [Boltz-1](https://huggingface.co/boltz-community/boltz-1/tree/7c1d83b779e4c65ecc37dfdf0c6b2788076f31e1) and [Boltz-2](https://huggingface.co/boltz-community/boltz-2/tree/6fdef46d763fee7fbb83ca5501ccceff43b85607) snapshots before launching it. It checks all three checkpoint digests against the repositories' Git LFS metadata, including cached files. This costs a full local read per checkpoint per job. Prediction stays local. Other static resources can still come from Hugging Face.
- The [current AlphaFold 3 source](https://github.com/google-deepmind/alphafold3) is Apache 2.0. Separate [DeepMind terms](https://github.com/google-deepmind/alphafold3/blob/main/WEIGHTS_TERMS_OF_USE.md) cover weights and outputs. The Clerk flag limits access. It cannot determine whether a specific project or use qualifies. See [access controls](README.md#model-licences-and-access).
- [Apache 2.0 section 4(d)](https://www.apache.org/licenses/LICENSE-2.0#redistribution) covers attribution text supplied in a NOTICE file. No separate NOTICE file was found in the reviewed upstream trees for Protenix, Chai, [OpenFold3](https://github.com/aqlaboratory/openfold-3/tree/0.5.1), [Transformers](https://github.com/huggingface/transformers/tree/v4.57.6) or current AlphaFold 3. The credits page links the terms and identifies contributors. [RCSB citation guidance](https://www.rcsb.org/pages/policies) and [UniProt licensing](https://www.uniprot.org/help/license) apply to data imported from those services.
- The marketing page contains no RFD4 or Proteina references. AlphaFold 3 was removed from its model lists.

## Open checks

- **UNVERIFIED — TODO** [OpenBind’s announcement](https://openbind.uk/news/blog-openbind-0-advancing-open-molecular-structure-prediction/) explicitly includes OpenBind-0 weights under Apache 2.0. A [separate review](https://www.arca.inc/bio/openfold3) reports a generic CC BY 4.0 file in the storage bucket. Record the exact checkpoint digest, preserve the notices supplied with it and ask the publisher to reconcile any conflicting terms before distribution. No OpenFold3 access restriction was added.
- **UNVERIFIED — TODO** Validate dependency resolution, accelerator support, actual model files and the Docker and Apptainer builds in a separately approved environment. No packages or weights were installed for this review. Check the final binary distributions and their transitive dependencies for additional licence and NOTICE files before redistribution.
- **UNVERIFIED — TODO** Verify the production Clerk classifications and eligibility of each organization before enabling AlphaFold 3. The automated tests use mocked Clerk metadata and signed test tickets. No live organization settings changed.
