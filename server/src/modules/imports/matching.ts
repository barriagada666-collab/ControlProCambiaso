import { cleanRut, formatRut, validateRut } from '../../domain/rut.js';

export const MATCH_CLASSIFICATIONS = [
  'EXACT_RUT',
  'PROBABLE_NAME',
  'PARTIAL_MATCH',
  'INACTIVE_WORKER',
  'NEW_WORKER',
  'DUPLICATE_IN_FILE',
  'INSUFFICIENT_DATA',
  'CONFLICT',
] as const;

export type MatchClassification = (typeof MATCH_CLASSIFICATIONS)[number];

export interface MatchCandidateInput {
  key?: string;
  rut?: string;
  name?: string;
  section?: string;
  dateKey?: string;
}

export interface MatchableWorker {
  id: string;
  rut: string;
  name: string;
  section: string;
  jobTitle: string;
  active: boolean;
  deletedAt: Date | string | null;
}

export interface CandidateMatch {
  key: string | null;
  imported: MatchCandidateInput;
  normalizedRut: string | null;
  rutValid: boolean;
  classification: MatchClassification;
  matchKind: 'RUT' | 'NAME' | 'NONE';
  similarity: number | null;
  suggestedWorkerId: string | null;
  suggestedWorker: MatchableWorker | null;
  alternativeWorkers: MatchableWorker[];
  requiresHumanDecision: boolean;
  recommendedAction: string;
  reason: string;
}

const normalizeName = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const levenshtein = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
};

/** Similitud 0..1 combinando proporción de Levenshtein y coincidencia de tokens del nombre. */
export const nameSimilarity = (left: string, right: string): number => {
  const a = normalizeName(left);
  const b = normalizeName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const edit = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const tokensA = new Set(a.split(' '));
  const tokensB = new Set(b.split(' '));
  const shared = [...tokensA].filter(token => tokensB.has(token)).length;
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union === 0 ? 0 : shared / union;
  return Math.round((edit * 0.45 + jaccard * 0.55) * 1000) / 1000;
};

const isInactive = (worker: MatchableWorker): boolean => !worker.active || worker.deletedAt !== null;

const toPublicWorker = (worker: MatchableWorker): MatchableWorker => worker;

const bestNameMatches = (name: string, workers: MatchableWorker[]) =>
  workers
    .map(worker => ({ worker, similarity: nameSimilarity(name, worker.name) }))
    .filter(entry => entry.similarity >= 0.5)
    .sort((a, b) => b.similarity - a.similarity);

const classificationFor = (
  rutValid: boolean,
  rutProvided: boolean,
  rutWorker: MatchableWorker | undefined,
  nameMatches: { worker: MatchableWorker; similarity: number }[],
  hasName: boolean
): { classification: MatchClassification; matchKind: CandidateMatch['matchKind']; similarity: number | null; worker: MatchableWorker | null; reason: string; action: string } => {
  const bestName = nameMatches[0];
  if (rutWorker) {
    const contradictory = bestName && bestName.worker.id !== rutWorker.id && bestName.similarity >= 0.8;
    if (contradictory) {
      return {
        classification: 'CONFLICT', matchKind: 'RUT', similarity: bestName.similarity, worker: rutWorker ?? null,
        reason: `El RUT coincide con ${rutWorker.name}, pero el nombre se parece a ${bestName.worker.name}.`,
        action: 'Revisar manualmente cuál trabajador corresponde antes de continuar.',
      };
    }
    if (isInactive(rutWorker)) {
      return {
        classification: 'INACTIVE_WORKER', matchKind: 'RUT', similarity: 1, worker: rutWorker ?? null,
        reason: 'El RUT coincide con un trabajador inactivo o eliminado lógicamente.',
        action: 'Reactivar el trabajador (con autorización) o excluir el registro.',
      };
    }
    return {
      classification: 'EXACT_RUT', matchKind: 'RUT', similarity: 1, worker: rutWorker ?? null,
      reason: 'El RUT coincide exactamente con un trabajador activo.',
      action: 'Asociar automáticamente al trabajador existente.',
    };
  }

  if (rutProvided && !rutValid) {
    if (bestName && bestName.similarity >= 0.8) {
      return {
        classification: 'CONFLICT', matchKind: 'NAME', similarity: bestName.similarity, worker: bestName.worker,
        reason: 'El RUT importado es inválido, pero el nombre coincide con un trabajador existente.',
        action: 'Corregir el RUT o confirmar manualmente la asociación.',
      };
    }
    return {
      classification: 'CONFLICT', matchKind: 'NONE', similarity: null, worker: null,
      reason: 'El RUT importado no supera la validación de dígito verificador.',
      action: 'Corregir el RUT antes de importar.',
    };
  }

  if (bestName) {
    if (bestName.similarity >= 0.8) {
      return {
        classification: isInactive(bestName.worker) ? 'INACTIVE_WORKER' : 'PROBABLE_NAME',
        matchKind: 'NAME', similarity: bestName.similarity, worker: bestName.worker,
        reason: isInactive(bestName.worker)
          ? 'El nombre coincide con un trabajador inactivo; la identidad no está confirmada.'
          : 'El nombre y apellidos coinciden de forma aproximada; la identidad no está confirmada.',
        action: isInactive(bestName.worker)
          ? 'Revisar, reactivar si corresponde, o crear un trabajador nuevo.'
          : 'Confirmar la asociación o crear un trabajador nuevo si es otra persona.',
      };
    }
    return {
      classification: 'PARTIAL_MATCH', matchKind: 'NAME', similarity: bestName.similarity, worker: bestName.worker,
      reason: 'Existe una coincidencia parcial por nombre; puede tratarse de otra persona.',
      action: 'Revisar la lista de candidatos antes de asociar.',
    };
  }

  if (!hasName) {
    return {
      classification: 'INSUFFICIENT_DATA', matchKind: 'NONE', similarity: null, worker: null,
      reason: 'No hay RUT válido ni nombre para identificar al trabajador.',
      action: 'Completar los datos o excluir el registro.',
    };
  }

  return {
    classification: 'NEW_WORKER', matchKind: 'NONE', similarity: null, worker: null,
    reason: 'No existe coincidencia en la base de datos.',
    action: 'Crear un trabajador nuevo.',
  };
};

/** Clasifica candidatos importados contra la base de datos sin escribir nada. */
export const classifyCandidates = (
  candidates: MatchCandidateInput[],
  workers: MatchableWorker[]
): {
  results: CandidateMatch[];
  summary: Record<MatchClassification | 'TOTAL', number>;
} => {
  const byRut = new Map<string, MatchableWorker>();
  for (const worker of workers) byRut.set(cleanRut(worker.rut), worker);

  const seenRuts = new Map<string, number>();
  const seenNames = new Map<string, number>();
  const results: CandidateMatch[] = [];

  candidates.forEach((candidate, index) => {
    const rawRut = candidate.rut?.trim() ?? '';
    const hasRut = rawRut.length > 0;
    const rutValid = hasRut ? validateRut(rawRut) : false;
    const normalizedRut = hasRut ? cleanRut(rawRut) : null;
    const name = candidate.name?.trim() ?? '';
    const hasName = name.length > 0;
    const normalizedName = normalizeName(name);

    const duplicateOf = [
      normalizedRut ? seenRuts.get(normalizedRut) : undefined,
      normalizedName ? seenNames.get(normalizedName) : undefined,
    ].find(value => value !== undefined);
    if (normalizedRut) seenRuts.set(normalizedRut, index);
    if (normalizedName) seenNames.set(normalizedName, index);

    const rutWorker = rutValid && normalizedRut ? byRut.get(normalizedRut) : undefined;
    const nameMatches = hasName ? bestNameMatches(name, workers) : [];
    const base = classificationFor(rutValid, hasRut, rutWorker, nameMatches, hasName);

    let classification = base.classification;
    let reason = base.reason;
    let action = base.action;
    if (duplicateOf !== undefined) {
      classification = 'DUPLICATE_IN_FILE';
      reason = `El registro está repetido dentro del archivo (fila ${duplicateOf + 1}).`;
      action = 'Marcar como duplicado y conservar solo una fila.';
    }

    const suggested = base.worker;
    results.push({
      key: candidate.key ?? `fila-${index + 1}`,
      imported: candidate,
      normalizedRut: normalizedRut ? formatRut(normalizedRut) : null,
      rutValid,
      classification,
      matchKind: base.matchKind,
      similarity: base.similarity,
      suggestedWorkerId: suggested?.id ?? null,
      suggestedWorker: suggested ? toPublicWorker(suggested) : null,
      alternativeWorkers: nameMatches
        .filter(entry => entry.worker.id !== suggested?.id && entry.similarity >= 0.5)
        .slice(0, 4)
        .map(entry => entry.worker),
      requiresHumanDecision: !['EXACT_RUT', 'NEW_WORKER'].includes(classification),
      recommendedAction: action,
      reason,
    });
  });

  const summary = Object.fromEntries(
    ['TOTAL', ...MATCH_CLASSIFICATIONS].map(key => [key, 0])
  ) as Record<MatchClassification | 'TOTAL', number>;
  summary.TOTAL = results.length;
  for (const result of results) summary[result.classification] += 1;
  return { results, summary };
};
