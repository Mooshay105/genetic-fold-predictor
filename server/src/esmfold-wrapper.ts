/** Hugging Face model id the `esmfold-hf` command loads, as given in the transformers ESM docs. */
export const ESMFOLD_HF_MODEL = "facebook/esmfold_v1";

/** Immutable revision of the MIT-licensed model and configuration. */
export const ESMFOLD_HF_REVISION = "75a3841ee059df2bf4d56688166c8fb459ddd97a";

/** Name of the command fold-server writes into the ESMFold venv. */
export const ESMFOLD_HF_BIN = "esmfold-hf";

/**
 * Python source of `esmfold-hf`, which takes the same flags as ESM's `esm-fold` (`-i`, `-o`,
 * `--num-recycles`, `--cpu-only`) and writes `<name>.pdb` per FASTA record with pLDDT (0-100) in the
 * B-factor column. Chains split by `:` are joined with ESM's 25-residue poly-G linker and a residue
 * index jump of 512 per chain (`esm/esmfold/v1/misc.py`), and the linker is left out of the PDB.
 */
export const ESMFOLD_HF_SOURCE = `import argparse
import sys
from importlib import metadata
from pathlib import Path

MODEL_ID = "${ESMFOLD_HF_MODEL}"
LINKER = "G" * 25
CHAIN_OFFSET = 512


def read_fasta(path):
    records = []
    header = None
    parts = []
    for raw in Path(path).read_text().splitlines():
        line = raw.strip()
        if line.startswith(">"):
            if header is not None:
                records.append((header, "".join(parts)))
            words = line[1:].split()
            header = Path(words[0]).name if words else "seq%d" % len(records)
            parts = []
        elif line:
            parts.append(line)
    if header is not None:
        records.append((header, "".join(parts)))
    return records


def encode(sequence, order):
    chains = [chain for chain in sequence.upper().split(":") if chain]
    unknown = order["X"]
    aatype, residx, keep, chain_index = [], [], [], []
    position = 0
    for i, chain in enumerate(chains):
        if i > 0:
            for aa in LINKER:
                aatype.append(order[aa])
                residx.append(position + (i - 1) * CHAIN_OFFSET)
                keep.append(0.0)
                chain_index.append(i - 1)
                position += 1
        for aa in chain:
            aatype.append(order.get(aa, unknown))
            residx.append(position + i * CHAIN_OFFSET)
            keep.append(1.0)
            chain_index.append(i)
            position += 1
    return aatype, residx, keep, chain_index


def main():
    parser = argparse.ArgumentParser(prog="${ESMFOLD_HF_BIN}", description="Fold protein FASTA records with ESMFold through Hugging Face transformers.")
    parser.add_argument("-i", "--fasta", type=Path, required=True)
    parser.add_argument("-o", "--pdb", type=Path, required=True)
    parser.add_argument("--num-recycles", type=int, default=None)
    parser.add_argument("--cpu-only", action="store_true")
    parser.add_argument("--version", action="version", version="${ESMFOLD_HF_BIN} (transformers %s)" % metadata.version("transformers"))
    args = parser.parse_args()

    records = read_fasta(args.fasta)
    if not records:
        sys.exit("No sequences in %s" % args.fasta)

    import numpy as np
    import torch
    from transformers import EsmForProteinFolding
    from transformers.models.esm.openfold_utils import OFProtein, atom14_to_atom37, residue_constants, to_pdb

    device = "cuda" if torch.cuda.is_available() and not args.cpu_only else "cpu"
    model = EsmForProteinFolding.from_pretrained(MODEL_ID, revision="${ESMFOLD_HF_REVISION}").eval()
    if device == "cpu":
        model.esm.float()
    model = model.to(device)
    args.pdb.mkdir(parents=True, exist_ok=True)

    for name, sequence in records:
        aatype, residx, keep, chain_index = encode(sequence, residue_constants.restype_order_with_x)
        if not aatype:
            sys.exit("Record %s has no residues" % name)
        input_ids = torch.tensor([aatype], device=device)
        with torch.no_grad():
            output = model(
                input_ids,
                attention_mask=torch.ones_like(input_ids),
                position_ids=torch.tensor([residx], device=device),
                num_recycles=args.num_recycles,
            )
        positions = atom14_to_atom37(output["positions"][-1], output).cpu().numpy()[0]
        mask = output["atom37_atom_exists"].cpu().numpy()[0] * np.asarray(keep, dtype=np.float32)[:, None]
        plddt = output["plddt"].float().cpu().numpy()[0] * 100
        protein = OFProtein(
            aatype=np.asarray(aatype),
            atom_positions=positions,
            atom_mask=mask,
            residue_index=np.asarray(residx) + 1,
            b_factors=plddt,
            chain_index=np.asarray(chain_index),
        )
        (args.pdb / ("%s.pdb" % name)).write_text(to_pdb(protein))
        mean = float((plddt * mask).sum() / max(mask.sum(), 1))
        print("%s: %d residues, mean pLDDT %.1f" % (name, int(sum(keep)), mean), flush=True)


if __name__ == "__main__":
    main()
`;

/**
 * Builds the `esmfold-hf` script that runs with a venv's Python.
 * @param python Absolute path of the venv's Python interpreter, used as the shebang.
 * @returns The script text.
 */
export function esmfoldWrapperScript(python: string): string {
	return `#!${python}\n${ESMFOLD_HF_SOURCE}`;
}
