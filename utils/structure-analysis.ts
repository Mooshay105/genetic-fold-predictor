import { ParsedResidue, parseResidues } from "./confidence";

/** Result of a 3D Kabsch rigid-body superposition between two structures. */
export type AlignmentResult = {
	/** Root-mean-square deviation across aligned representative atoms, in Å. */
	rmsd: number;
	/** Approximate TM-score (0..1; >0.5 indicates same fold). */
	tmScore: number;
	/** Number of matched residues used in the alignment. */
	alignedCount: number;
	/** Optimal 3×3 rotation matrix applied to the reference structure. */
	rotation: [[number, number, number], [number, number, number], [number, number, number]];
	/** Optimal 3D translation vector applied after rotation. */
	translation: [number, number, number];
	/** Transformed coordinate file text (PDB or mmCIF) ready to overlay in 3Dmol.js. */
	transformedText: string;
	/** Format of `transformedText`. */
	format: "pdb" | "cif";
};

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3];

/** Euclidean distance between two 3D points in Å. */
export function distance3D(a: Vec3, b: Vec3): number {
	const dx = a[0] - b[0];
	const dy = a[1] - b[1];
	const dz = a[2] - b[2];
	return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function matMul(A: Mat3, B: Mat3): Mat3 {
	const C: Mat3 = [
		[0, 0, 0],
		[0, 0, 0],
		[0, 0, 0],
	];
	for (let i = 0; i < 3; i++) {
		for (let j = 0; j < 3; j++) {
			C[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
		}
	}
	return C;
}

function matTranspose(A: Mat3): Mat3 {
	return [
		[A[0][0], A[1][0], A[2][0]],
		[A[0][1], A[1][1], A[2][1]],
		[A[0][2], A[1][2], A[2][2]],
	];
}

function matDet(A: Mat3): number {
	return (
		A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
		A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
		A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0])
	);
}

function matVec(A: Mat3, v: Vec3): Vec3 {
	return [
		A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
		A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
		A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2],
	];
}

function cross(a: Vec3, b: Vec3): Vec3 {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

function norm(v: Vec3): number {
	return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

function normalize(v: Vec3): Vec3 {
	const n = norm(v);
	return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [1, 0, 0];
}

/**
 * Symmetric 3×3 Jacobi eigendecomposition: returns eigenvalues (descending) and columns of eigenvectors V.
 */
function jacobiEigen3(S: Mat3): { values: Vec3; vectors: Mat3 } {
	const A: Mat3 = [
		[S[0][0], S[0][1], S[0][2]],
		[S[1][0], S[1][1], S[1][2]],
		[S[2][0], S[2][1], S[2][2]],
	];
	const V: Mat3 = [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1],
	];
	const pairs: [number, number][] = [[0, 1], [0, 2], [1, 2]];
	for (let iter = 0; iter < 50; iter++) {
		let maxOff = 0;
		for (const [p, q] of pairs) {
			const apq = A[p][q];
			if (Math.abs(apq) > maxOff) maxOff = Math.abs(apq);
			if (Math.abs(apq) < 1e-13) continue;
			const tau = (A[q][q] - A[p][p]) / (2 * apq);
			const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
			const c = 1 / Math.sqrt(1 + t * t);
			const s = t * c;
			const app = A[p][p] - t * apq;
			const aqq = A[q][q] + t * apq;
			A[p][p] = app;
			A[q][q] = aqq;
			A[p][q] = 0;
			A[q][p] = 0;
			for (let r = 0; r < 3; r++) {
				if (r !== p && r !== q) {
					const arp = A[r][p];
					const arq = A[r][q];
					A[r][p] = c * arp - s * arq;
					A[p][r] = A[r][p];
					A[r][q] = s * arp + c * arq;
					A[q][r] = A[r][q];
				}
				const vrp = V[r][p];
				const vrq = V[r][q];
				V[r][p] = c * vrp - s * vrq;
				V[r][q] = s * vrp + c * vrq;
			}
		}
		if (maxOff < 1e-12) break;
	}

	const idx = [0, 1, 2].sort((i, j) => A[j][j] - A[i][i]);
	const values: Vec3 = [A[idx[0]][idx[0]], A[idx[1]][idx[1]], A[idx[2]][idx[2]]];
	const vectors: Mat3 = [
		[V[0][idx[0]], V[0][idx[1]], V[0][idx[2]]],
		[V[1][idx[0]], V[1][idx[1]], V[1][idx[2]]],
		[V[2][idx[0]], V[2][idx[1]], V[2][idx[2]]],
	];
	// Ensure right-handed eigenvector basis
	if (matDet(vectors) < 0) {
		vectors[0][2] = -vectors[0][2];
		vectors[1][2] = -vectors[1][2];
		vectors[2][2] = -vectors[2][2];
	}
	return { values, vectors };
}

/**
 * Computes optimal Kabsch superposition mapping `mobile` points onto `target` points:
 * `transformed = R * p + t` minimizing RMSD.
 */
export function kabschSuperpose(mobile: Vec3[], target: Vec3[]): {
	rotation: Mat3;
	translation: Vec3;
	rmsd: number;
	tmScore: number;
} {
	const n = Math.min(mobile.length, target.length);
	if (n === 0) {
		return {
			rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
			translation: [0, 0, 0],
			rmsd: 0,
			tmScore: 0,
		};
	}

	const meanM: Vec3 = [0, 0, 0];
	const meanT: Vec3 = [0, 0, 0];
	for (let i = 0; i < n; i++) {
		meanM[0] += mobile[i][0];
		meanM[1] += mobile[i][1];
		meanM[2] += mobile[i][2];
		meanT[0] += target[i][0];
		meanT[1] += target[i][1];
		meanT[2] += target[i][2];
	}
	meanM[0] /= n; meanM[1] /= n; meanM[2] /= n;
	meanT[0] /= n; meanT[1] /= n; meanT[2] /= n;

	// Covariance matrix H = sum_i (m_i - meanM)(t_i - meanT)^T
	const H: Mat3 = [
		[0, 0, 0],
		[0, 0, 0],
		[0, 0, 0],
	];
	for (let i = 0; i < n; i++) {
		const mx = mobile[i][0] - meanM[0];
		const my = mobile[i][1] - meanM[1];
		const mz = mobile[i][2] - meanM[2];
		const tx = target[i][0] - meanT[0];
		const ty = target[i][1] - meanT[1];
		const tz = target[i][2] - meanT[2];
		H[0][0] += mx * tx; H[0][1] += mx * ty; H[0][2] += mx * tz;
		H[1][0] += my * tx; H[1][1] += my * ty; H[1][2] += my * tz;
		H[2][0] += mz * tx; H[2][1] += mz * ty; H[2][2] += mz * tz;
	}

	// SVD of H = U Σ V^T via eigendecomposition of H^T H = V Σ^2 V^T
	const Ht = matTranspose(H);
	const HtH = matMul(Ht, H);
	const { values, vectors: V } = jacobiEigen3(HtH);

	const v0: Vec3 = [V[0][0], V[1][0], V[2][0]];
	const v1: Vec3 = [V[0][1], V[1][1], V[2][1]];
	const v2: Vec3 = [V[0][2], V[1][2], V[2][2]];

	const hv0 = matVec(H, v0);
	const hv1 = matVec(H, v1);
	const u0 = norm(hv0) > 1e-10 ? normalize(hv0) : [1, 0, 0] as Vec3;
	let u1: Vec3;
	if (norm(hv1) > 1e-10) {
		const dot = hv1[0] * u0[0] + hv1[1] * u0[1] + hv1[2] * u0[2];
		u1 = normalize([hv1[0] - dot * u0[0], hv1[1] - dot * u0[1], hv1[2] - dot * u0[2]]);
	} else {
		const basis: Vec3 = Math.abs(u0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
		u1 = normalize(cross(u0, basis));
	}
	let u2 = normalize(cross(u0, u1));
	const hv2 = matVec(H, v2);
	const sign = values[2] > 1e-10 && (hv2[0] * u2[0] + hv2[1] * u2[1] + hv2[2] * u2[2]) < 0 ? -1 : 1;
	// R = V * diag(1, 1, d) * U^T maps centered mobile -> centered target
	const detSign = sign;
	if (detSign < 0) {
		u2 = [-u2[0], -u2[1], -u2[2]];
	}
	const Ut: Mat3 = [
		[u0[0], u0[1], u0[2]],
		[u1[0], u1[1], u1[2]],
		[u2[0], u2[1], u2[2]],
	];
	let R = matMul(V, Ut);
	if (matDet(R) < 0) {
		const Vfix: Mat3 = [
			[V[0][0], V[0][1], -V[0][2]],
			[V[1][0], V[1][1], -V[1][2]],
			[V[2][0], V[2][1], -V[2][2]],
		];
		R = matMul(Vfix, Ut);
	}

	const rotMeanM = matVec(R, meanM);
	const translation: Vec3 = [
		meanT[0] - rotMeanM[0],
		meanT[1] - rotMeanM[1],
		meanT[2] - rotMeanM[2],
	];

	const d0 = n > 15 ? Math.max(0.5, 1.24 * Math.cbrt(n - 15) - 1.8) : 0.5;
	let sqSum = 0;
	let tmSum = 0;
	for (let i = 0; i < n; i++) {
		const rotated = matVec(R, mobile[i]);
		const p: Vec3 = [
			rotated[0] + translation[0],
			rotated[1] + translation[1],
			rotated[2] + translation[2],
		];
		const d = distance3D(p, target[i]);
		sqSum += d * d;
		tmSum += 1 / (1 + (d / d0) * (d / d0));
	}
	return {
		rotation: R,
		translation,
		rmsd: Math.sqrt(sqSum / n),
		tmScore: tmSum / n,
	};
}

function matchResidueCoords(mobile: ParsedResidue[], target: ParsedResidue[]): { m: Vec3[]; t: Vec3[] } {
	const mPolymers = mobile.filter((r) => !r.isHet && r.coord);
	const tPolymers = target.filter((r) => !r.isHet && r.coord);

	// First try exact (chain, resSeq) match
	const targetMap = new Map<string, Vec3>();
	for (const r of tPolymers) {
		if (r.coord) targetMap.set(`${r.chain}:${r.resSeq}`, r.coord);
	}
	const exactM: Vec3[] = [];
	const exactT: Vec3[] = [];
	for (const r of mPolymers) {
		const hit = targetMap.get(`${r.chain}:${r.resSeq}`);
		if (hit && r.coord) {
			exactM.push(r.coord);
			exactT.push(hit);
		}
	}
	if (exactM.length >= 3) return { m: exactM, t: exactT };

	// Fallback: sequential index match across polymer residues (common when comparing PDB chain IDs vs predicted chain A)
	const count = Math.min(mPolymers.length, tPolymers.length);
	const m: Vec3[] = [];
	const t: Vec3[] = [];
	for (let i = 0; i < count; i++) {
		if (mPolymers[i].coord && tPolymers[i].coord) {
			m.push(mPolymers[i].coord!);
			t.push(tPolymers[i].coord!);
		}
	}
	return { m, t };
}

function transformPdb(text: string, R: Mat3, t: Vec3): string {
	return text
		.split(/\r?\n/)
		.map((line) => {
			if (!line.startsWith("ATOM  ") && !line.startsWith("HETATM")) return line;
			const x = Number.parseFloat(line.slice(30, 38));
			const y = Number.parseFloat(line.slice(38, 46));
			const z = Number.parseFloat(line.slice(46, 54));
			if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return line;
			const p = matVec(R, [x, y, z]);
			const nx = (p[0] + t[0]).toFixed(3).padStart(8);
			const ny = (p[1] + t[1]).toFixed(3).padStart(8);
			const nz = (p[2] + t[2]).toFixed(3).padStart(8);
			return `${line.slice(0, 30)}${nx}${ny}${nz}${line.slice(54)}`;
		})
		.join("\n");
}

function transformCif(text: string, R: Mat3, t: Vec3): string {
	const lines = text.split(/\r?\n/);
	const out: string[] = [];
	const cols: string[] = [];
	let inAtomLoop = false;
	let reading = false;
	let iX = -1;
	let iY = -1;
	let iZ = -1;

	for (const raw of lines) {
		const trimmed = raw.trim();
		if (trimmed === "loop_") {
			if (reading) {
				inAtomLoop = false;
				reading = false;
			}
			cols.length = 0;
			inAtomLoop = true;
			out.push(raw);
			continue;
		}
		if (inAtomLoop && trimmed.startsWith("_atom_site.")) {
			cols.push(trimmed.slice("_atom_site.".length).split(/\s+/)[0]);
			out.push(raw);
			continue;
		}
		if (inAtomLoop && trimmed.startsWith("_")) {
			inAtomLoop = false;
			reading = false;
			out.push(raw);
			continue;
		}
		if (inAtomLoop && cols.length > 0 && trimmed !== "" && !trimmed.startsWith("#")) {
			if (!reading) {
				reading = true;
				iX = cols.indexOf("Cartn_x");
				iY = cols.indexOf("Cartn_y");
				iZ = cols.indexOf("Cartn_z");
			}
			if (trimmed.startsWith("data_") || trimmed === "stop_") {
				inAtomLoop = false;
				reading = false;
				out.push(raw);
				continue;
			}
			if (iX !== -1 && iY !== -1 && iZ !== -1) {
				const tokens = trimmed.match(/'[^']*'|"[^"]*"|\S+/g);
				if (tokens && tokens.length >= cols.length) {
					const x = Number.parseFloat(tokens[iX]);
					const y = Number.parseFloat(tokens[iY]);
					const z = Number.parseFloat(tokens[iZ]);
					if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
						const p = matVec(R, [x, y, z]);
						tokens[iX] = (p[0] + t[0]).toFixed(3);
						tokens[iY] = (p[1] + t[1]).toFixed(3);
						tokens[iZ] = (p[2] + t[2]).toFixed(3);
						out.push(tokens.join(" "));
						continue;
					}
				}
			}
		}
		out.push(raw);
	}
	return out.join("\n");
}

/**
 * Superposes `mobile` onto `target` via Kabsch alignment, returning RMSD, TM-score,
 * and the coordinate-transformed `mobile` structure for 3D overlay.
 * @throws Error when fewer than 3 residues can be matched between the two structures.
 */
export function alignStructures(
	mobile: { text: string; format: "pdb" | "cif" },
	target: { text: string; format: "pdb" | "cif" },
): AlignmentResult {
	const mRes = parseResidues(mobile.text, mobile.format);
	const tRes = parseResidues(target.text, target.format);
	const { m, t } = matchResidueCoords(mRes, tRes);
	if (m.length < 3) {
		throw new Error("Need at least 3 matching polymer residues with coordinates to align structures.");
	}
	const { rotation, translation, rmsd, tmScore } = kabschSuperpose(m, t);
	const transformedText =
		mobile.format === "pdb"
			? transformPdb(mobile.text, rotation, translation)
			: transformCif(mobile.text, rotation, translation);
	return {
		rmsd,
		tmScore,
		alignedCount: m.length,
		rotation,
		translation,
		transformedText,
		format: mobile.format,
	};
}
