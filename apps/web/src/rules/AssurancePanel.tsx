export function AssurancePanel() {
  return (
    <section className="re-assurance-shell" aria-label="Rule assurance and verification model">
      <div className="re-panel-head">
        <div>
          <h3>Assurance &amp; Verification Model</h3>
          <p className="re-hint">
            Read-only overview of how Swaraj evaluates rules, what the Lean model proves, what runs
            at the gateway boundary, and what a receipt establishes.
          </p>
        </div>
      </div>

      <div className="re-assurance-grid">
        <article className="re-assurance-section">
          <h4>Rule Precedence (Fail-Closed)</h4>
          <ol className="re-list">
            <li><strong>FORBID</strong> always wins — blocks even when a PERMIT or REQUIRE_APPROVAL rule matches.</li>
            <li><strong>REQUIRE_APPROVAL</strong> stops automatic execution and holds the action for human approval.</li>
            <li><strong>PERMIT</strong> allows only when no FORBID or REQUIRE_APPROVAL rule matches.</li>
            <li><strong>DEFAULT_DENY</strong> blocks any action that matches no PERMIT rule.</li>
          </ol>
        </article>

        <article className="re-assurance-section">
          <h4>Machine-Checked Lean Model (<code>packages/lean/Gate</code>)</h4>
          <ul className="re-list">
            <li><code>Mandate.lean</code>: proves <code>default_deny_sound</code>, <code>forbid_always_wins</code>, and <code>allow_iff_permit_without_forbid</code>.</li>
            <li><code>Approval.lean</code>: proves <code>forbid_beats_approval</code>, <code>approval_rule_stops_allow</code>, and <code>allow_implies_mandate_allow</code>.</li>
            <li><code>Concrete.lean</code>, <code>Bridge.lean</code>, <code>Budget.lean</code>: prove execution requires ALLOW and spend stays within cap when accounting holds.</li>
            <li>
              <strong>Link to TypeScript:</strong> <code>Refinement.lean</code>, bounded exhaustive
              tests, and randomized property tests check the TS evaluator against the Lean
              characterization. Changes to Lean definitions follow <code>pnpm check:lean</code>.
            </li>
          </ul>
        </article>

        <article className="re-assurance-section">
          <h4>Gateway Runtime Checks (Outside Lean Rule Model)</h4>
          <ul className="re-list">
            <li>Schema validation (<code>AgentMandateSchema</code> &amp; <code>UnifiedActionSchema</code>), fail-closed on malformed inputs.</li>
            <li>Validity window (<code>validFrom</code> / <code>validUntil</code>), action expiry, and clock-skew checks.</li>
            <li>Optional secp256k1 <code>agentSigner</code> signature check and <code>programCertifier</code> target certificate check.</li>
            <li>Untrusted provenance verification and dual-engine Z3 SMT cross-check (<code>ENGINE_DISAGREEMENT</code> fails closed).</li>
          </ul>
        </article>

        <article className="re-assurance-section">
          <h4>What a Receipt Establishes</h4>
          <p className="re-hint">
            A verified Swaraj receipt binds a specific <code>intentHash</code>, exact active{" "}
            <code>policyHash</code>, and gateway authorization decision (plus proof verification
            status when enabled). It proves the gateway evaluated that action against that immutable
            mandate revision — it does <em>not</em> replace venue-side settlement finality or audit
            off-gateway actions.
          </p>
        </article>
      </div>
    </section>
  );
}
