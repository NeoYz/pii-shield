import { LegalPage } from './legal-page';

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="Template - replace with your legal text before launch."
    >
      <p>
        This page describes how this deployment of PII Shield processes data.
        The operator of the deployment (not the software project) is the data
        controller.
      </p>
      <p>
        <strong>What we process.</strong> Text sent to the detection API, the
        anonymization mappings kept for reversible de-anonymization, audit
        events, usage counters and account data (email, name, role).
      </p>
      <p>
        <strong>Retention.</strong> Anonymization sessions expire after their
        configured TTL. Audit and usage records are kept for the
        operator&rsquo;s configured retention period.
      </p>
      <p>
        <strong>Where data goes.</strong> Optional NER backends can forward text
        to the configured endpoint (local model, Presidio sidecar or an LLM
        provider chosen by the operator).
      </p>
      <p>
        <strong>Your rights.</strong> Contact the operator of this deployment to
        export or delete your data.
      </p>
      <p className="text-xs">
        This is a placeholder page. A real deployment should serve its own
        Privacy Policy.
      </p>
    </LegalPage>
  );
}
