import { LegalPage } from './legal-page';

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated="Template - replace with your legal text before launch."
    >
      <p>
        These terms govern the use of this deployment of PII Shield (the
        &ldquo;Service&rdquo;). By signing in you agree to them on behalf of
        your organization.
      </p>
      <p>
        <strong>Acceptable use.</strong> The Service detects and masks personal
        data. You remain responsible for the data you submit, for having a
        lawful basis to process it, and for the credentials of your users.
      </p>
      <p>
        <strong>Availability.</strong> Uptime commitments depend on your plan.
        Self-hosted deployments are operated by your own administrators.
      </p>
      <p>
        <strong>Liability.</strong> The Service is provided &ldquo;as is&rdquo;
        to the extent permitted by law. Nothing here replaces your own
        compliance obligations.
      </p>
      <p className="text-xs">
        This is a placeholder page. A real deployment should serve its own Terms
        of Service.
      </p>
    </LegalPage>
  );
}
