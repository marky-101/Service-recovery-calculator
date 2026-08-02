import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateAssessment,
  createEmptyAssessment,
  migrateAssessment,
  previousTimeBand,
  roundDownToTimeBand,
} from "../lib/assessment.ts";

function completeAssessment() {
  const data = createEmptyAssessment();
  data.context.service = "Community nursing";
  data.context.activity = "Record and review visits";
  data.context.system = "Care record";
  data.impacts.patientSafety = 24;
  data.impacts.serviceDelivery = 24;
  data.impacts.legalData = 24;
  data.impacts.organisational = 24;
  data.continuity.minimumService = "Urgent visits continue";
  data.continuity.workaroundStatus = "yes";
  data.continuity.workaroundSafeHours = 24;
  data.recovery.maximumDataAgeHours = 2;
  data.recovery.sourceReliability = "yes";
  return data;
}

test("uses the earliest unacceptable impact", () => {
  const data = completeAssessment();
  data.impacts.patientSafety = 4;
  data.impacts.legalData = 12;
  const result = calculateAssessment(data);
  assert.equal(result.mtpdHours, 4);
  assert.deepEqual(result.controllingImpacts, ["Patient safety and quality"]);
});

test("handles Class 0 as a continuous-availability requirement", () => {
  const data = completeAssessment();
  data.impacts.patientSafety = 0;
  const result = calculateAssessment(data);
  assert.equal(result.mtpdHours, 0);
  assert.equal(result.rtoHours, 0);
  assert.match(result.mtpdClass, /Class 0/i);
  assert.match(result.warnings.join(" "), /failover/i);
});

test("uses the planning band below maximum downtime", () => {
  assert.equal(previousTimeBand(24), 12);
  assert.equal(previousTimeBand(4), 2);
  assert.equal(roundDownToTimeBand(7.9), 4);
  assert.equal(calculateAssessment(completeAssessment()).rtoHours, 12);
});

test("no workaround does not force a zero RTO", () => {
  const data = completeAssessment();
  data.continuity.workaroundStatus = "no";
  data.continuity.workaroundSafeHours = "";
  assert.equal(calculateAssessment(data).rtoHours, 12);
});

test("uses the selected data age when information can be rebuilt reliably", () => {
  const data = completeAssessment();
  data.recovery.maximumDataAgeHours = 4;
  assert.equal(calculateAssessment(data).rpoHours, 4);
});

test("uses a near-continuous data target for unreliable or unknown reconstruction", () => {
  for (const answer of ["no", "unsure"] as const) {
    const data = completeAssessment();
    data.recovery.sourceReliability = answer;
    const result = calculateAssessment(data);
    assert.equal(result.rpoHours, 0);
    assert.match(result.warnings.join(" "), /near-continuous/i);
  }
});

test("keeps targets when the catch-up estimate fits safely", () => {
  const data = completeAssessment();
  data.continuity.manualItemsPerHour = 20;
  data.continuity.catchupCapacityPerHour = 20;
  data.continuity.safeCatchupHours = 20;
  const result = calculateAssessment(data);
  assert.equal(result.rtoHours, 12);
  assert.equal(result.rpoHours, 2);
  assert.equal(result.catchupHours, 14);
  assert.equal(result.catchupAdjusted, false);
  assert.equal(result.catchupFeasible, true);
});

test("tightens RTO first when catch-up would take too long", () => {
  const data = completeAssessment();
  data.continuity.manualItemsPerHour = 20;
  data.continuity.catchupCapacityPerHour = 20;
  data.continuity.safeCatchupHours = 4;
  const result = calculateAssessment(data);
  assert.equal(result.rtoHours, 2);
  assert.equal(result.rpoHours, 2);
  assert.equal(result.catchupAdjusted, true);
  assert.equal(result.catchupFeasible, true);
});

test("tightens RPO after RTO when the safe catch-up period is shorter", () => {
  const data = completeAssessment();
  data.continuity.manualItemsPerHour = 20;
  data.continuity.catchupCapacityPerHour = 20;
  data.continuity.safeCatchupHours = 1;
  const result = calculateAssessment(data);
  assert.equal(result.rtoHours, 0);
  assert.equal(result.rpoHours, 1);
  assert.equal(result.catchupFeasible, true);
});

test("reports an unresolved workload risk where no catch-up capacity exists", () => {
  const data = completeAssessment();
  data.continuity.manualItemsPerHour = 10;
  data.continuity.catchupCapacityPerHour = 0;
  data.continuity.safeCatchupHours = 8;
  const result = calculateAssessment(data);
  assert.equal(result.catchupFeasible, false);
  assert.match(result.warnings.join(" "), /no spare capacity/i);
});

test("shows known capability gaps and permits unknown technical answers", () => {
  const unknown = calculateAssessment(completeAssessment());
  assert.deepEqual(unknown.gaps, []);

  const data = completeAssessment();
  data.recovery.supplierRtoHours = 24;
  data.recovery.testedRpoHours = 4;
  const result = calculateAssessment(data);
  assert.equal(result.gaps.length, 2);
  assert.match(result.gaps.join(" "), /Supplier service recovery/i);
  assert.match(result.gaps.join(" "), /Tested data recovery/i);
});

test("migrates version 1 service, impacts, workload, IT and governance data", () => {
  const migrated = migrateAssessment({
    version: "1.0",
    updatedAt: "2026-01-01T00:00:00.000Z",
    context: {
      organisation: "Example Trust",
      service: "Urgent care",
      activity: "Coordinate referrals",
      system: "Referral platform",
      operatingHours: "24/7",
      peakPeriod: "Weekday mornings",
    },
    impacts: {
      clinical: { thresholdHours: 4, evidence: "Clinical review" },
      access: { thresholdHours: 12, evidence: "Queue review" },
      legal: { thresholdHours: 24, evidence: "Records duty" },
      workforce: { thresholdHours: 8, evidence: "Staffing" },
      financial: { thresholdHours: 48, evidence: "Cost" },
      equality: { thresholdHours: 24, evidence: "Access" },
    },
    continuity: {
      minimumService: "Urgent referrals continue",
      workaround: "Numbered paper log",
      workaroundAvailable: true,
      workaroundSafeHours: 8,
      peakTransactionsPerHour: 20,
      continuingPercent: 50,
      reentryPercent: 80,
      dependencies: ["Network", "Supplier support"],
      dependencyNotes: "Confirm out-of-hours support",
    },
    recovery: {
      maximumDataAgeHours: 2,
      reconstructionSource: "Paper log",
      sourceReliable: true,
      catchupCapacityPerHour: 12,
      supplierRtoHours: 8,
      supplierRpoHours: 4,
      testedRtoHours: 12,
      testedRpoHours: 4,
      lastTestedDate: "2025-12-01",
    },
    governance: {
      serviceOwnerRole: "Service owner",
      continuityLeadRole: "EPRR lead",
      itDrOwnerRole: "IT lead",
      status: "Ready for review",
      reviewDate: "2026-06-01",
      decisionNotes: "Review supplier gap",
    },
  });

  assert.ok(migrated);
  assert.equal(migrated.version, "2.0");
  assert.equal(migrated.context.service, "Urgent care");
  assert.equal(migrated.context.operatingPattern, "24/7 · Weekday mornings");
  assert.deepEqual(migrated.impacts, {
    patientSafety: 4,
    serviceDelivery: 12,
    legalData: 24,
    organisational: 8,
  });
  assert.equal(migrated.continuity.manualItemsPerHour, 8);
  assert.deepEqual(migrated.continuity.dependencies, ["Network", "Supplier support"]);
  assert.equal(migrated.recovery.supplierRtoHours, 8);
  assert.deepEqual(migrated.governance.reviewedBy, ["serviceOwner", "continuity", "itDr"]);
  assert.equal(migrated.governance.status, "Ready for review");
});
