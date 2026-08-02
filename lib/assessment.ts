export const ASSESSMENT_VERSION = "2.0";

export const IMPACT_GROUPS = [
  {
    id: "patientSafety",
    label: "Patient safety and quality",
    help: "When could the outage affect safe care, clinical decisions or patient outcomes?",
  },
  {
    id: "serviceDelivery",
    label: "Delivering the service",
    help: "When would delays, access problems or reduced service become unacceptable?",
  },
  {
    id: "legalData",
    label: "Legal and data responsibilities",
    help: "When could records, reporting, safeguarding or regulatory duties be compromised?",
  },
  {
    id: "organisational",
    label: "Staff, partners and the organisation",
    help: "When would workload, cost, inequalities, partner services or reputation be seriously affected?",
  },
] as const;

export type ImpactGroupId = (typeof IMPACT_GROUPS)[number]["id"];
export type NumericInput = number | "";
export type AnswerState = "yes" | "no" | "unsure" | "";
export type ReviewGroup = "serviceOwner" | "continuity" | "itDr" | "clinicalSafety";

export type AssessmentData = {
  version: string;
  updatedAt: string;
  context: {
    organisation: string;
    service: string;
    activity: string;
    system: string;
    operatingPattern: string;
  };
  impacts: Record<ImpactGroupId, NumericInput>;
  impactNotes: string;
  continuity: {
    minimumService: string;
    workaroundStatus: AnswerState;
    workaroundDescription: string;
    workaroundSafeHours: NumericInput;
    manualItemsPerHour: NumericInput;
    catchupCapacityPerHour: NumericInput;
    safeCatchupHours: NumericInput;
    dependencies: string[];
    dependencyNotes: string;
  };
  recovery: {
    maximumDataAgeHours: NumericInput;
    sourceReliability: AnswerState;
    reconstructionSource: string;
    supplierRtoHours: NumericInput;
    supplierRpoHours: NumericInput;
    testedRtoHours: NumericInput;
    testedRpoHours: NumericInput;
    lastTestedDate: string;
  };
  governance: {
    reviewedBy: ReviewGroup[];
    status: "Draft" | "Ready for review" | "Approved locally";
    reviewDate: string;
    decisionNotes: string;
  };
};

export type AssessmentResult = {
  mtpdHours: number | null;
  mtpdClass: string;
  controllingImpacts: string[];
  rtoHours: number | null;
  rpoHours: number | null;
  projectedBacklog: number | null;
  catchupHours: number | null;
  catchupFeasible: boolean | null;
  catchupAdjusted: boolean;
  gaps: string[];
  evidenceGaps: string[];
  warnings: string[];
};

export const TIME_BANDS = [0, 0.25, 0.5, 1, 2, 4, 8, 12, 24, 48, 72, 168] as const;

const n = (value: NumericInput): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export function roundDownToTimeBand(hours: number): number {
  if (hours <= 0) return 0;
  return TIME_BANDS.filter((candidate) => candidate <= hours).at(-1) ?? 0;
}

export function previousTimeBand(hours: number): number {
  if (hours <= 0) return 0;
  return TIME_BANDS.filter((candidate) => candidate < hours).at(-1) ?? 0;
}

export function referenceClass(hours: number | null): string {
  if (hours === null) return "Not established";
  if (hours === 0) return "Class 0 · no disruption is safe";
  if (hours <= 24) return "Class A · within 24 hours";
  if (hours <= 48) return "Class B · within 48 hours";
  if (hours < 72) return "Between NHS reference bands · local review";
  return "Class C · 72 hours or more";
}

function tightenForCatchup(
  startingRto: number,
  startingRpo: number,
  itemsPerHour: number,
  capacityPerHour: number,
  safeCatchupHours: number,
) {
  const duration = (rto: number, rpo: number) =>
    capacityPerHour > 0 ? (itemsPerHour * (rto + rpo)) / capacityPerHour : Number.POSITIVE_INFINITY;

  if (duration(startingRto, startingRpo) <= safeCatchupHours) {
    return { rto: startingRto, rpo: startingRpo, adjusted: false };
  }

  const rtoCandidates = [...TIME_BANDS]
    .filter((candidate) => candidate <= startingRto)
    .sort((a, b) => b - a);
  for (const candidate of rtoCandidates) {
    if (duration(candidate, startingRpo) <= safeCatchupHours) {
      return { rto: candidate, rpo: startingRpo, adjusted: candidate !== startingRto };
    }
  }

  const rpoCandidates = [...TIME_BANDS]
    .filter((candidate) => candidate <= startingRpo)
    .sort((a, b) => b - a);
  for (const candidate of rpoCandidates) {
    if (duration(0, candidate) <= safeCatchupHours) {
      return { rto: 0, rpo: candidate, adjusted: true };
    }
  }

  return { rto: 0, rpo: 0, adjusted: true };
}

export function calculateAssessment(data: AssessmentData): AssessmentResult {
  const evidenceGaps: string[] = [];
  const warnings: string[] = [];
  const gaps: string[] = [];

  const assessedImpacts = IMPACT_GROUPS.flatMap((group) => {
    const hours = n(data.impacts[group.id]);
    if (hours === null) {
      evidenceGaps.push(`Answer when ${group.label.toLowerCase()} becomes unacceptable.`);
      return [];
    }
    return [{ label: group.label, hours }];
  });

  const mtpdHours = assessedImpacts.length
    ? Math.min(...assessedImpacts.map((impact) => impact.hours))
    : null;
  const controllingImpacts = mtpdHours === null
    ? []
    : assessedImpacts.filter((impact) => impact.hours === mtpdHours).map((impact) => impact.label);

  if (!data.continuity.minimumService.trim()) {
    evidenceGaps.push("Describe the minimum service that must continue.");
  }
  if (!data.continuity.workaroundStatus) {
    evidenceGaps.push("Say whether a safe temporary way of working is available.");
  }
  if (data.continuity.workaroundStatus === "yes" && n(data.continuity.workaroundSafeHours) === null) {
    evidenceGaps.push("Say how long the temporary way of working remains safe.");
  }

  let rtoHours = mtpdHours === null ? null : previousTimeBand(mtpdHours);
  const workaroundSafeHours = n(data.continuity.workaroundSafeHours);
  if (rtoHours !== null && data.continuity.workaroundStatus === "yes" && workaroundSafeHours !== null) {
    rtoHours = Math.min(rtoHours, roundDownToTimeBand(workaroundSafeHours));
  }
  if (data.continuity.workaroundStatus === "unsure") {
    warnings.push("The temporary way of working has not been confirmed as safe; this needs review.");
  }
  if (mtpdhoursIsImmediate(mtpdHours)) {
    warnings.push("No interruption is considered safe. Resilient availability or automatic failover is needed; ordinary disaster recovery alone is not enough.");
  }

  const maximumDataAge = n(data.recovery.maximumDataAgeHours);
  if (maximumDataAge === null) {
    evidenceGaps.push("Choose how much recent information could safely be missing.");
  }
  if (!data.recovery.sourceReliability) {
    evidenceGaps.push("Say whether missing information can be rebuilt from a reliable source.");
  }

  let rpoHours: number | null = maximumDataAge;
  if (data.recovery.sourceReliability === "no" || data.recovery.sourceReliability === "unsure") {
    rpoHours = 0;
    warnings.push(
      data.recovery.sourceReliability === "no"
        ? "Missing information cannot be rebuilt reliably, so the data target must be near-continuous."
        : "It is not known whether missing information can be rebuilt reliably, so use a near-continuous data target until this is confirmed.",
    );
  }

  const itemsPerHour = n(data.continuity.manualItemsPerHour);
  const catchupCapacity = n(data.continuity.catchupCapacityPerHour);
  const safeCatchup = n(data.continuity.safeCatchupHours);
  const hasAnyCatchupInput = [itemsPerHour, catchupCapacity, safeCatchup].some((value) => value !== null);
  const hasCompleteCatchupInput = [itemsPerHour, catchupCapacity, safeCatchup].every((value) => value !== null);
  let catchupAdjusted = false;

  if (hasAnyCatchupInput && !hasCompleteCatchupInput) {
    warnings.push("The catch-up estimate is incomplete. Add all three optional figures or leave them all blank.");
  }

  if (
    hasCompleteCatchupInput && rtoHours !== null && rpoHours !== null &&
    itemsPerHour !== null && catchupCapacity !== null && safeCatchup !== null
  ) {
    if (itemsPerHour > 0 && catchupCapacity === 0) {
      warnings.push("The team has no spare capacity to clear work created during an outage.");
    } else {
      const tightened = tightenForCatchup(rtoHours, rpoHours, itemsPerHour, catchupCapacity, safeCatchup);
      rtoHours = tightened.rto;
      rpoHours = tightened.rpo;
      catchupAdjusted = tightened.adjusted;
      if (tightened.adjusted) {
        warnings.push("The recovery targets were tightened so the estimated backlog can be cleared within the safe catch-up time.");
      }
    }
  }

  const projectedBacklog =
    itemsPerHour !== null && rtoHours !== null && rpoHours !== null
      ? itemsPerHour * (rtoHours + rpoHours)
      : null;
  const catchupHours =
    projectedBacklog !== null && catchupCapacity !== null && catchupCapacity > 0
      ? projectedBacklog / catchupCapacity
      : projectedBacklog === 0
        ? 0
        : null;
  const catchupFeasible =
    catchupHours !== null && safeCatchup !== null
      ? catchupHours <= safeCatchup
      : projectedBacklog !== null && projectedBacklog > 0 && catchupCapacity === 0
        ? false
        : null;

  const capabilityChecks: Array<[string, NumericInput, number | null, "service" | "data"]> = [
    ["Supplier service recovery", data.recovery.supplierRtoHours, rtoHours, "service"],
    ["Tested service recovery", data.recovery.testedRtoHours, rtoHours, "service"],
    ["Supplier data recovery", data.recovery.supplierRpoHours, rpoHours, "data"],
    ["Tested data recovery", data.recovery.testedRpoHours, rpoHours, "data"],
  ];
  for (const [label, capabilityInput, requirement, kind] of capabilityChecks) {
    const capability = n(capabilityInput);
    if (capability !== null && requirement !== null && capability > requirement) {
      gaps.push(
        `${label} (${formatHours(capability)}) does not meet the recommended ${kind} target (${formatHours(requirement)}).`,
      );
    }
  }

  return {
    mtpdHours,
    mtpdClass: referenceClass(mtpdHours),
    controllingImpacts,
    rtoHours,
    rpoHours,
    projectedBacklog,
    catchupHours,
    catchupFeasible,
    catchupAdjusted,
    gaps,
    evidenceGaps: [...new Set(evidenceGaps)],
    warnings,
  };
}

function mtpdhoursIsImmediate(hours: number | null) {
  return hours === 0;
}

export function formatHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "Not established";
  if (hours === 0) return "Immediate / continuous";
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  if (hours === 1) return "1 hour";
  if (hours < 48) return `${Number(hours.toFixed(1))} hours`;
  const days = hours / 24;
  return `${Number(days.toFixed(1))} days`;
}

export function createEmptyAssessment(): AssessmentData {
  return {
    version: ASSESSMENT_VERSION,
    updatedAt: new Date().toISOString(),
    context: {
      organisation: "",
      service: "",
      activity: "",
      system: "",
      operatingPattern: "",
    },
    impacts: {
      patientSafety: "",
      serviceDelivery: "",
      legalData: "",
      organisational: "",
    },
    impactNotes: "",
    continuity: {
      minimumService: "",
      workaroundStatus: "",
      workaroundDescription: "",
      workaroundSafeHours: "",
      manualItemsPerHour: "",
      catchupCapacityPerHour: "",
      safeCatchupHours: "",
      dependencies: [],
      dependencyNotes: "",
    },
    recovery: {
      maximumDataAgeHours: "",
      sourceReliability: "",
      reconstructionSource: "",
      supplierRtoHours: "",
      supplierRpoHours: "",
      testedRtoHours: "",
      testedRpoHours: "",
      lastTestedDate: "",
    },
    governance: {
      reviewedBy: [],
      status: "Draft",
      reviewDate: "",
      decisionNotes: "",
    },
  };
}

type LegacyRecord = Record<string, unknown>;

function asRecord(value: unknown): LegacyRecord {
  return value && typeof value === "object" ? value as LegacyRecord : {};
}

function legacyNumber(value: unknown): NumericInput {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : "";
}

function legacyText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function earliestLegacyImpact(...values: unknown[]): NumericInput {
  const numbers = values.map(legacyNumber).filter((value): value is number => typeof value === "number");
  return numbers.length ? Math.min(...numbers) : "";
}

export function migrateAssessment(value: unknown): AssessmentData | null {
  const source = asRecord(value);
  if (source.version === ASSESSMENT_VERSION) {
    const empty = createEmptyAssessment();
    const candidate = source as unknown as AssessmentData;
    return {
      ...empty,
      ...candidate,
      context: { ...empty.context, ...asRecord(candidate.context) },
      impacts: { ...empty.impacts, ...asRecord(candidate.impacts) },
      continuity: { ...empty.continuity, ...asRecord(candidate.continuity) },
      recovery: { ...empty.recovery, ...asRecord(candidate.recovery) },
      governance: { ...empty.governance, ...asRecord(candidate.governance) },
    } as AssessmentData;
  }

  if (source.version !== "1.0") return null;

  const context = asRecord(source.context);
  const impacts = asRecord(source.impacts);
  const clinical = asRecord(impacts.clinical);
  const access = asRecord(impacts.access);
  const legal = asRecord(impacts.legal);
  const workforce = asRecord(impacts.workforce);
  const financial = asRecord(impacts.financial);
  const equality = asRecord(impacts.equality);
  const continuity = asRecord(source.continuity);
  const recovery = asRecord(source.recovery);
  const governance = asRecord(source.governance);

  const peak = legacyNumber(continuity.peakTransactionsPerHour);
  const continuing = legacyNumber(continuity.continuingPercent);
  const reentry = legacyNumber(continuity.reentryPercent);
  const manualItemsPerHour =
    typeof peak === "number" && typeof continuing === "number" && typeof reentry === "number"
      ? peak * (continuing / 100) * (reentry / 100)
      : "";

  const reviewedBy: ReviewGroup[] = [];
  if (legacyText(governance.serviceOwnerRole)) reviewedBy.push("serviceOwner");
  if (legacyText(governance.continuityLeadRole)) reviewedBy.push("continuity");
  if (legacyText(governance.itDrOwnerRole)) reviewedBy.push("itDr");
  if (legacyText(governance.clinicalSafetyOfficerRole)) reviewedBy.push("clinicalSafety");
  const legacyStatus = legacyText(governance.status);
  const status: AssessmentData["governance"]["status"] =
    legacyStatus === "Ready for review" || legacyStatus === "Approved locally" ? legacyStatus : "Draft";

  const migrated = createEmptyAssessment();
  return {
    ...migrated,
    updatedAt: legacyText(source.updatedAt) || migrated.updatedAt,
    context: {
      organisation: legacyText(context.organisation),
      service: legacyText(context.service),
      activity: legacyText(context.activity),
      system: legacyText(context.system),
      operatingPattern: [legacyText(context.operatingHours), legacyText(context.peakPeriod)].filter(Boolean).join(" · "),
    },
    impacts: {
      patientSafety: legacyNumber(clinical.thresholdHours),
      serviceDelivery: legacyNumber(access.thresholdHours),
      legalData: legacyNumber(legal.thresholdHours),
      organisational: earliestLegacyImpact(
        workforce.thresholdHours,
        financial.thresholdHours,
        equality.thresholdHours,
      ),
    },
    impactNotes: [
      legacyText(clinical.evidence), legacyText(access.evidence), legacyText(legal.evidence),
      legacyText(workforce.evidence), legacyText(financial.evidence), legacyText(equality.evidence),
    ].filter(Boolean).join("; "),
    continuity: {
      ...migrated.continuity,
      minimumService: legacyText(continuity.minimumService),
      workaroundStatus: typeof continuity.workaroundAvailable === "boolean"
        ? continuity.workaroundAvailable ? "yes" : "no"
        : "",
      workaroundDescription: legacyText(continuity.workaround),
      workaroundSafeHours: legacyNumber(continuity.workaroundSafeHours),
      manualItemsPerHour,
      catchupCapacityPerHour: legacyNumber(recovery.catchupCapacityPerHour),
      dependencies: Array.isArray(continuity.dependencies)
        ? continuity.dependencies.filter((item): item is string => typeof item === "string")
        : [],
      dependencyNotes: legacyText(continuity.dependencyNotes),
    },
    recovery: {
      maximumDataAgeHours: legacyNumber(recovery.maximumDataAgeHours),
      sourceReliability: typeof recovery.sourceReliable === "boolean"
        ? recovery.sourceReliable ? "yes" : "no"
        : "",
      reconstructionSource: legacyText(recovery.reconstructionSource),
      supplierRtoHours: legacyNumber(recovery.supplierRtoHours),
      supplierRpoHours: legacyNumber(recovery.supplierRpoHours),
      testedRtoHours: legacyNumber(recovery.testedRtoHours),
      testedRpoHours: legacyNumber(recovery.testedRpoHours),
      lastTestedDate: legacyText(recovery.lastTestedDate),
    },
    governance: {
      reviewedBy,
      status,
      reviewDate: legacyText(governance.reviewDate),
      decisionNotes: legacyText(governance.decisionNotes),
    },
  };
}
