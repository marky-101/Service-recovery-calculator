"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  ASSESSMENT_VERSION,
  IMPACT_GROUPS,
  TIME_BANDS,
  AssessmentData,
  AnswerState,
  NumericInput,
  ReviewGroup,
  calculateAssessment,
  createEmptyAssessment,
  formatHours,
  migrateAssessment,
} from "@/lib/assessment";

const STORAGE_KEY = "nhs-rto-rpo-assessment-v2";
const LEGACY_STORAGE_KEY = "nhs-rto-rpo-assessment-v1";
const STEPS = ["About the service", "Outage impact", "Working temporarily", "Data and IT", "Recommendation"];
const DEPENDENCIES = ["Power or hosting", "Network", "Logins and access", "Interfaces or data feeds", "Supplier support", "Phones or communications", "Other connected systems"];
const REVIEW_GROUPS: Array<{ id: ReviewGroup; label: string }> = [
  { id: "serviceOwner", label: "Service owner" },
  { id: "continuity", label: "Business continuity / EPRR" },
  { id: "itDr", label: "IT / disaster recovery" },
  { id: "clinicalSafety", label: "Clinical Safety Officer" },
];

const TIME_OPTIONS = TIME_BANDS.map((value) => [value, value === 0 ? "No safe interruption" : formatHours(value)] as const);
type FieldError = { id: string; message: string };
type EditableSection = "context" | "continuity" | "recovery" | "governance";

export default function Home() {
  const [data, setData] = useState<AssessmentData>(() => createEmptyAssessment());
  const [step, setStep] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saveState, setSaveState] = useState("Draft stays on this device");
  const errorRef = useRef<HTMLDivElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const result = useMemo(() => calculateAssessment(data), [data]);

  useEffect(() => {
    let restored: AssessmentData | null = null;
    let message: string | null = null;
    try {
      const currentDraft = localStorage.getItem(STORAGE_KEY);
      const earlierDraft = localStorage.getItem(LEGACY_STORAGE_KEY);
      const saved = currentDraft ?? earlierDraft;
      if (saved) {
        restored = migrateAssessment(JSON.parse(saved));
        if (!restored) message = "Saved draft could not be read";
        else if (!currentDraft && earlierDraft) {
          message = "Your earlier draft was updated to the simpler format";
        }
      }
    } catch {
      message = "Saved draft could not be read";
    }
    window.queueMicrotask(() => {
      if (restored) setData(restored);
      if (message) setSaveState(message);
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timeout = window.setTimeout(() => {
      try {
        const updated = { ...data, version: ASSESSMENT_VERSION, updatedAt: new Date().toISOString() };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        setSaveState(`Saved on this device at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
      } catch {
        setSaveState("Draft could not be saved");
      }
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [data, hydrated]);

  const updateSection = <K extends EditableSection>(section: K, patch: Partial<AssessmentData[K]>) => {
    setData((current) => ({ ...current, [section]: { ...current[section], ...patch } }));
  };

  const validateStep = (index: number): FieldError[] => {
    if (index === 0) {
      return [
        ["service", data.context.service, "Enter the service or team."],
        ["activity", data.context.activity, "Enter the important task supported by the system."],
        ["system", data.context.system, "Enter the supporting system."],
      ].filter((item) => !item[1].trim()).map((item) => ({ id: item[0], message: item[2] }));
    }
    if (index === 1) {
      return IMPACT_GROUPS.flatMap((group) => data.impacts[group.id] === ""
        ? [{ id: `impact-${group.id}`, message: `Choose when ${group.label.toLowerCase()} becomes unacceptable.` }]
        : []);
    }
    if (index === 2) {
      const missing: FieldError[] = [];
      if (!data.continuity.minimumService.trim()) missing.push({ id: "minimumService", message: "Describe the minimum service that must continue." });
      if (!data.continuity.workaroundStatus) missing.push({ id: "workaround-yes", message: "Say whether a safe temporary way of working is available." });
      if (data.continuity.workaroundStatus === "yes" && data.continuity.workaroundSafeHours === "") {
        missing.push({ id: "workaroundSafeHours", message: "Choose how long the temporary way of working remains safe." });
      }
      return missing;
    }
    if (index === 3) {
      const missing: FieldError[] = [];
      if (data.recovery.maximumDataAgeHours === "") missing.push({ id: "maximumDataAgeHours", message: "Choose how much recent information could safely be missing." });
      if (!data.recovery.sourceReliability) missing.push({ id: "source-yes", message: "Say whether missing information can be rebuilt reliably." });
      return missing;
    }
    return [];
  };

  const goNext = () => {
    const nextErrors = validateStep(step);
    setErrors(nextErrors);
    if (nextErrors.length) {
      window.setTimeout(() => errorRef.current?.focus(), 0);
      return;
    }
    setStep((current) => Math.min(4, current + 1));
    window.scrollTo({ top: document.getElementById("assessment")?.offsetTop ?? 0, behavior: "smooth" });
  };

  const exportAssessment = () => {
    const payload = JSON.stringify({ ...data, version: ASSESSMENT_VERSION, updatedAt: new Date().toISOString() }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(data.context.system || "service-recovery-assessment").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importAssessment = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const migrated = migrateAssessment(JSON.parse(await file.text()));
      if (!migrated) throw new Error("Unsupported assessment");
      setData(migrated);
      setStep(0);
      setErrors([]);
      setSaveState("Saved assessment opened on this device");
    } catch {
      setErrors([{ id: "import-assessment", message: "That file is not a valid assessment copy." }]);
      window.setTimeout(() => errorRef.current?.focus(), 0);
    } finally {
      event.target.value = "";
    }
  };

  const clearAssessment = () => {
    if (!window.confirm("Start again with a blank assessment? Save a copy first if you may need this one.")) return;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    setData(createEmptyAssessment());
    setStep(0);
    setErrors([]);
    setSaveState("New blank assessment");
  };

  const technicalAnswers = [
    data.recovery.supplierRtoHours,
    data.recovery.supplierRpoHours,
    data.recovery.testedRtoHours,
    data.recovery.testedRpoHours,
  ].filter((value) => value !== "").length;

  return (
    <main>
      <header className="topbar no-print">
        <a className="brand" href="#top" aria-label="Service recovery assessment home">
          <span className="brand-mark" aria-hidden="true">SR</span>
          <span>Service recovery assessment</span>
        </a>
        <span className="pilot-badge">Private pilot</span>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow">A simple continuity planning tool</p>
          <h1>How quickly does your system need to recover?</h1>
          <p className="lead">Answer a few questions about what your service needs during an outage. No technical knowledge needed.</p>
          <div className="hero-meta"><span>About 5–7 minutes</span><span>Draft result for local review</span><span>Nothing is sent to a server</span></div>
          <a className="button primary no-print" href="#assessment">Start the assessment</a>
        </div>
        <aside className="plain-result-preview" aria-label="What you will get">
          <p className="card-kicker">Your result will explain</p>
          <div><span>1</span><p><strong>When the service must return</strong><small>Recovery Time Objective (RTO)</small></p></div>
          <div><span>2</span><p><strong>How recent the restored data must be</strong><small>Recovery Point Objective (RPO)</small></p></div>
          <div><span>3</span><p><strong>When the outage becomes unacceptable</strong><small>Maximum tolerable downtime</small></p></div>
        </aside>
      </section>

      <section className="privacy-strip no-print" aria-label="Privacy notice">
        <strong>Your answers stay in this browser.</strong>
        <span>Do not enter patient details or staff-identifiable information.</span>
      </section>

      <section className="glossary-wrap no-print">
        <details className="glossary">
          <summary>What do RTO, RPO and maximum downtime mean?</summary>
          <div className="glossary-grid">
            <p><strong>Maximum downtime</strong><span>The point when disruption would become unacceptable for the service.</span></p>
            <p><strong>RTO</strong><span>How quickly the service or important task should be restored.</span></p>
            <p><strong>RPO</strong><span>How old the restored information can be without causing unacceptable risk.</span></p>
          </div>
        </details>
      </section>

      <section className="assessment-shell" id="assessment">
        <div className="assessment-head no-print">
          <div>
            <p className="section-number">Your assessment</p>
            <h2>{STEPS[step]}</h2>
            <p className="progress-copy">Step {step + 1} of 5 · Most people finish in 5–7 minutes</p>
          </div>
          <div className="file-actions">
            <span className="save-state" role="status">{saveState}</span>
            <button className="quiet-button" type="button" onClick={exportAssessment}>Save a copy</button>
            <button className="quiet-button" type="button" onClick={() => importRef.current?.click()}>Open saved copy</button>
            <input ref={importRef} id="import-assessment" className="visually-hidden" type="file" accept="application/json" onChange={importAssessment} />
            <button className="quiet-button danger" type="button" onClick={clearAssessment}>Start again</button>
          </div>
        </div>

        <div className="progress-track no-print" aria-hidden="true"><span style={{ width: `${((step + 1) / 5) * 100}%` }} /></div>

        <nav className="stepper no-print" aria-label="Assessment steps">
          <ol>{STEPS.map((label, index) => (
            <li key={label} className={index === step ? "active" : index < step ? "complete" : ""}>
              <button type="button" onClick={() => index <= step && setStep(index)} disabled={index > step} aria-current={index === step ? "step" : undefined}>
                <span>{index < step ? "✓" : index + 1}</span><small>{label}</small>
              </button>
            </li>
          ))}</ol>
        </nav>

        {errors.length > 0 && (
          <div ref={errorRef} className="error-summary no-print" role="alert" tabIndex={-1}>
            <h3>Please answer these questions</h3>
            <ul>{errors.map((error) => <li key={`${error.id}-${error.message}`}><a href={`#${error.id}`}>{error.message}</a></li>)}</ul>
          </div>
        )}

        <form className="form-card" onSubmit={(event) => event.preventDefault()}>
          {step === 0 && (
            <fieldset>
              <legend>Tell us what the service needs</legend>
              <p className="fieldset-intro">Start with the important work, rather than the technology.</p>
              <div className="two-col">
                <Field id="organisation" label="Organisation (optional)" value={data.context.organisation} onChange={(value) => updateSection("context", { organisation: value })} />
                <Field id="service" label="Service or team" value={data.context.service} onChange={(value) => updateSection("context", { service: value })} required placeholder="For example: Community nursing" />
              </div>
              <Field id="activity" label="What important task does the system support?" value={data.context.activity} onChange={(value) => updateSection("context", { activity: value })} required placeholder="For example: Record and review patient visits" />
              <Field id="system" label="Which system supports this task?" value={data.context.system} onChange={(value) => updateSection("context", { system: value })} required placeholder="System or application name" />
              <Field id="operatingPattern" label="When is the service busiest or most vulnerable? (optional)" value={data.context.operatingPattern} onChange={(value) => updateSection("context", { operatingPattern: value })} placeholder="For example: 24/7, with a peak each weekday morning" />
            </fieldset>
          )}

          {step === 1 && (
            <fieldset>
              <legend>When would the outage become unacceptable?</legend>
              <p className="fieldset-intro">Choose the earliest point at which each impact could no longer be accepted. If unsure, choose the safer, shorter time.</p>
              <div className="impact-list">
                {IMPACT_GROUPS.map((group) => (
                  <section className="impact-row" key={group.id} aria-labelledby={`impact-${group.id}-label`}>
                    <div><h3 id={`impact-${group.id}-label`}>{group.label}</h3><p>{group.help}</p></div>
                    <TimeSelect id={`impact-${group.id}`} label="Becomes unacceptable after" value={data.impacts[group.id]} onChange={(value) => setData((current) => ({ ...current, impacts: { ...current.impacts, [group.id]: value } }))} />
                  </section>
                ))}
              </div>
              <TextArea id="impactNotes" label="Short reason or evidence (optional)" value={data.impactNotes} onChange={(value) => setData((current) => ({ ...current, impactNotes: value }))} placeholder="For example: urgent results would no longer be visible to the on-call team." />
              <div className="plain-boundary" aria-live="polite"><span>Current maximum downtime</span><strong>{result.mtpdHours === 0 ? "No safe interruption" : formatHours(result.mtpdHours)}</strong><small>{result.controllingImpacts.length ? `Set by: ${result.controllingImpacts.join(", ")}` : "Complete all four answers"}</small></div>
            </fieldset>
          )}

          {step === 2 && (
            <fieldset>
              <legend>How would the team work temporarily?</legend>
              <p className="fieldset-intro">Think about the minimum safe service—not normal business as usual.</p>
              <TextArea id="minimumService" label="What is the minimum service that must continue?" value={data.continuity.minimumService} onChange={(value) => updateSection("continuity", { minimumService: value })} placeholder="For example: urgent work continues, while routine work can wait." />
              <AnswerCards name="workaround" legend="Is there a safe temporary way of working without the system?" value={data.continuity.workaroundStatus} onChange={(value) => updateSection("continuity", { workaroundStatus: value })} />
              {data.continuity.workaroundStatus === "yes" && (
                <div className="conditional-card">
                  <TimeSelect id="workaroundSafeHours" label="How long does it remain safe?" value={data.continuity.workaroundSafeHours} onChange={(value) => updateSection("continuity", { workaroundSafeHours: value })} />
                  <TextArea id="workaroundDescription" label="Briefly describe it (optional)" value={data.continuity.workaroundDescription} onChange={(value) => updateSection("continuity", { workaroundDescription: value })} placeholder="For example: use numbered paper forms and enter them after recovery." />
                </div>
              )}

              <details className="optional-block">
                <summary>Optional: estimate the work needed to catch up</summary>
                <p className="hint">Use rough figures. Leave all three blank if the team does not know yet.</p>
                <div className="three-col">
                  <NumberField id="manualItemsPerHour" label="Items needing entry for each hour offline" value={data.continuity.manualItemsPerHour} onChange={(value) => updateSection("continuity", { manualItemsPerHour: value })} suffix="items" />
                  <NumberField id="catchupCapacityPerHour" label="Extra items the team can clear each hour" value={data.continuity.catchupCapacityPerHour} onChange={(value) => updateSection("continuity", { catchupCapacityPerHour: value })} suffix="items" />
                  <NumberField id="safeCatchupHours" label="Longest safe time for clearing the backlog" value={data.continuity.safeCatchupHours} onChange={(value) => updateSection("continuity", { safeCatchupHours: value })} suffix="hours" />
                </div>
              </details>
            </fieldset>
          )}

          {step === 3 && (
            <fieldset>
              <legend>What information must be recovered?</legend>
              <p className="fieldset-intro">These questions set the data target. The IT checks underneath can be completed with an IT colleague or left as “Not known”.</p>
              <TimeSelect id="maximumDataAgeHours" label="How much recent information could safely be missing after recovery?" value={data.recovery.maximumDataAgeHours} onChange={(value) => updateSection("recovery", { maximumDataAgeHours: value })} zeroLabel="None — the data must be current" />
              <AnswerCards name="source" legend="Could missing information be rebuilt from a complete, reliable source?" value={data.recovery.sourceReliability} onChange={(value) => updateSection("recovery", { sourceReliability: value })} />
              {data.recovery.sourceReliability === "yes" && <Field id="reconstructionSource" label="What is the source? (optional)" value={data.recovery.reconstructionSource} onChange={(value) => updateSection("recovery", { reconstructionSource: value })} placeholder="For example: numbered, time-stamped downtime forms" />}

              <section className="it-check" aria-labelledby="it-check-title">
                <div className="it-check-head"><p className="card-kicker">You may need to ask IT</p><h3 id="it-check-title">Check whether current recovery arrangements can meet the need</h3><p>Choose “Not known” if these have not been confirmed. This will not stop the assessment.</p></div>
                <div className="two-col">
                  <TimeSelect id="supplierRtoHours" label="Supplier says the service can return within" value={data.recovery.supplierRtoHours} onChange={(value) => updateSection("recovery", { supplierRtoHours: value })} optional />
                  <TimeSelect id="supplierRpoHours" label="Supplier says restored data may be up to" value={data.recovery.supplierRpoHours} onChange={(value) => updateSection("recovery", { supplierRpoHours: value })} optional zeroLabel="No data loss" />
                  <TimeSelect id="testedRtoHours" label="Latest test restored the service within" value={data.recovery.testedRtoHours} onChange={(value) => updateSection("recovery", { testedRtoHours: value })} optional />
                  <TimeSelect id="testedRpoHours" label="Latest test restored data no older than" value={data.recovery.testedRpoHours} onChange={(value) => updateSection("recovery", { testedRpoHours: value })} optional zeroLabel="No data loss" />
                </div>
                <div className="field compact-field"><label htmlFor="lastTestedDate">Latest test date (optional)</label><input id="lastTestedDate" type="date" value={data.recovery.lastTestedDate} onChange={(event) => updateSection("recovery", { lastTestedDate: event.target.value })} /></div>
                <h4>What else does this system rely on? (optional)</h4>
                <div className="check-grid">{DEPENDENCIES.map((dependency) => <label key={dependency}><input type="checkbox" checked={data.continuity.dependencies.includes(dependency)} onChange={(event) => updateSection("continuity", { dependencies: event.target.checked ? [...data.continuity.dependencies, dependency] : data.continuity.dependencies.filter((item) => item !== dependency) })} />{dependency}</label>)}</div>
                <TextArea id="dependencyNotes" label="Dependency notes (optional)" value={data.continuity.dependencyNotes} onChange={(value) => updateSection("continuity", { dependencyNotes: value })} />
              </section>
            </fieldset>
          )}

          {step === 4 && (
            <div className="report" id="report">
              <div className="report-title">
                <div><p className="card-kicker">Draft recommendation</p><h2>{data.context.system || "System assessment"}</h2><p>{data.context.activity || "Important task not named"} · {data.context.service || "Service not named"}</p></div>
                <span className={`status status-${data.governance.status.toLowerCase().replaceAll(" ", "-")}`}>{data.governance.status}</span>
              </div>

              <div className="result-cards">
                <ResultCard label="Restore the service within" value={formatHours(result.rtoHours)} technical="Recovery Time Objective (RTO)" tone={result.rtoHours === 0 ? "red" : "blue"} />
                <ResultCard label="Restore data no older than" value={formatHours(result.rpoHours)} technical="Recovery Point Objective (RPO)" tone={result.rpoHours === 0 ? "red" : "green"} />
                <ResultCard label="Disruption becomes unacceptable after" value={result.mtpdHours === 0 ? "No safe interruption" : formatHours(result.mtpdHours)} technical="Maximum tolerable downtime (MTPD / MTD)" tone={result.mtpdHours === 0 ? "red" : "blue"} />
              </div>

              <section className="report-section result-explanation">
                <h3>Why this is the recommendation</h3>
                <p>{result.controllingImpacts.length ? `${result.controllingImpacts.join(" and ")} set the earliest unacceptable point.` : "The outage-impact answers are incomplete."} The service target is set one conservative planning step earlier and is then checked against the temporary way of working and any catch-up figures supplied.</p>
                <span className="reference-pill">{result.mtpdClass}</span>
              </section>

              <section className="report-section">
                <h3>Work that may need entering later</h3>
                {result.projectedBacklog === null ? <p>Not estimated. The optional catch-up questions can be completed with the service team if this workload could be significant.</p> : (
                  <div className="metric-row">
                    <div><span>Estimated items</span><strong>{Math.ceil(result.projectedBacklog)}</strong></div>
                    <div><span>Estimated clearance time</span><strong>{formatHours(result.catchupHours)}</strong></div>
                    <div><span>Within the safe catch-up time?</span><strong>{result.catchupFeasible === null ? "Not confirmed" : result.catchupFeasible ? "Yes" : "No — action needed"}</strong></div>
                  </div>
                )}
              </section>

              <section className={`report-section assurance ${result.gaps.length ? "attention" : ""}`}>
                <h3>IT recovery check</h3>
                {result.gaps.length ? <><p>Known arrangements do not yet meet the service need:</p><ul>{result.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></> : technicalAnswers ? <p>No gap was identified from the IT information entered. This still needs local confirmation and regular testing.</p> : <p>No IT targets or test results were entered. Ask IT to compare current capability with the recommendation.</p>}
              </section>

              {result.warnings.length > 0 && <section className="report-section warning-list"><h3>Important points to review</h3><ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></section>}

              <section className="report-section">
                <h3>Next review actions</h3>
                <ul>
                  {technicalAnswers < 4 && <li>Ask IT or the supplier to confirm any recovery targets or test results still marked as not known.</li>}
                  <li>{data.continuity.dependencies.length ? `Confirm and test the listed dependencies: ${data.continuity.dependencies.join(", ")}.` : "Confirm the power, network, login, supplier and connected-system dependencies."}</li>
                  {result.evidenceGaps.map((gap) => <li key={gap}>{gap}</li>)}
                  <li>Agree the targets through local service, continuity and IT governance before treating them as approved.</li>
                </ul>
              </section>

              <section className="report-section">
                <h3>Who has reviewed this?</h3>
                <p className="hint">Select groups only after they have reviewed the recommendation.</p>
                <div className="review-grid">{REVIEW_GROUPS.map((group) => <label key={group.id}><input type="checkbox" checked={data.governance.reviewedBy.includes(group.id)} onChange={(event) => updateSection("governance", { reviewedBy: event.target.checked ? [...data.governance.reviewedBy, group.id] : data.governance.reviewedBy.filter((item) => item !== group.id) })} />{group.label}</label>)}</div>
                <div className="two-col governance-row">
                  <div className="field"><label htmlFor="status">Local status</label><select id="status" value={data.governance.status} onChange={(event) => updateSection("governance", { status: event.target.value as AssessmentData["governance"]["status"] })}><option>Draft</option><option>Ready for review</option><option>Approved locally</option></select></div>
                  <div className="field"><label htmlFor="reviewDate">Review by</label><input id="reviewDate" type="date" value={data.governance.reviewDate} onChange={(event) => updateSection("governance", { reviewDate: event.target.value })} /></div>
                </div>
                <TextArea id="decisionNotes" label="Decision or follow-up notes (optional)" value={data.governance.decisionNotes} onChange={(value) => updateSection("governance", { decisionNotes: value })} />
              </section>

              <section className="report-section disclaimer"><h3>Important</h3><p>This tool gives a draft recommendation. It is not NHS England certification and does not replace a Business Impact Analysis, clinical-safety review, recovery testing or formal risk acceptance. Review at least annually and after a material change, incident or exercise.</p></section>
              <div className="report-actions no-print"><button className="button primary" type="button" onClick={() => window.print()}>Print or save as PDF</button><button className="button secondary" type="button" onClick={exportAssessment}>Save an assessment copy</button></div>
            </div>
          )}

          <div className="form-nav no-print">
            <button type="button" className="button secondary" onClick={() => { setStep((current) => Math.max(0, current - 1)); setErrors([]); }} disabled={step === 0}>Back</button>
            {step < 4 && <button type="button" className="button primary" onClick={goNext}>{step === 3 ? "See recommendation" : "Continue"}</button>}
          </div>
        </form>
      </section>

      <section className="sources">
        <div><p className="section-number">Guidance</p><h2>Based on NHS continuity principles</h2></div>
        <div className="source-links">
          <a href="https://www.england.nhs.uk/long-read/nhs-england-business-continuity-management-toolkit/" target="_blank" rel="noreferrer"><span>NHS England</span>Business Continuity Management Toolkit ↗</a>
          <a href="https://digital.nhs.uk/services/cloud-centre-of-excellence/infrastructure-centre-of-excellence/standards-policy-and-architecture/infrastructure-hosting-standards-for-the-nhs/disaster-recovery-and-business-continuity" target="_blank" rel="noreferrer"><span>NHS England Digital</span>Disaster recovery and business continuity ↗</a>
          <a href="https://service-manual.nhs.uk/accessibility/testing" target="_blank" rel="noreferrer"><span>NHS service manual</span>Accessibility guidance ↗</a>
        </div>
      </section>

      <footer><p>Service recovery assessment · Private decision-support pilot</p><p>Assessment format {ASSESSMENT_VERSION} · No official NHS endorsement implied</p></footer>
    </main>
  );
}

function Field({ id, label, value, onChange, placeholder, required }: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder?: string; required?: boolean }) {
  return <div className="field"><label htmlFor={id}>{label}{required && <span className="required"> required</span>}</label><input id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></div>;
}

function TextArea({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} rows={3} /></div>;
}

function NumberField({ id, label, value, onChange, suffix }: { id: string; label: string; value: NumericInput; onChange: (value: NumericInput) => void; suffix: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label><div className="input-suffix"><input id={id} type="number" min="0" step="any" value={value} onChange={(event) => onChange(event.target.value === "" ? "" : Math.max(0, Number(event.target.value)))} /><span>{suffix}</span></div></div>;
}

function TimeSelect({ id, label, value, onChange, optional, zeroLabel }: { id: string; label: string; value: NumericInput; onChange: (value: NumericInput) => void; optional?: boolean; zeroLabel?: string }) {
  return <div className="field time-field"><label htmlFor={id}>{label}</label><select id={id} value={value} onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))}><option value="">{optional ? "Not known" : "Choose a time"}</option>{TIME_OPTIONS.map(([time, text]) => <option key={time} value={time}>{time === 0 && zeroLabel ? zeroLabel : text}</option>)}</select></div>;
}

function AnswerCards({ name, legend, value, onChange }: { name: string; legend: string; value: AnswerState; onChange: (value: AnswerState) => void }) {
  return <fieldset className="answer-group"><legend>{legend}</legend><div className="answer-cards">{(["yes", "no", "unsure"] as const).map((answer) => <label key={answer} className={value === answer ? "selected" : ""}><input id={`${name}-${answer}`} type="radio" name={name} value={answer} checked={value === answer} onChange={() => onChange(answer)} /><span>{answer === "yes" ? "Yes" : answer === "no" ? "No" : "Not sure"}</span></label>)}</div></fieldset>;
}

function ResultCard({ label, value, technical, tone }: { label: string; value: string; technical: string; tone: "blue" | "green" | "red" }) {
  return <div className={`result-card ${tone}`}><span>{label}</span><strong>{value}</strong><small>{technical}</small></div>;
}
