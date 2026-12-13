export const SAMPLE_DOC_TITLE = "AetherCloud Enterprise Security & SLA Policy (v3.2)";
export const SAMPLE_DOC_SOURCE = "aethercloud-security-sla-v3.2.md";

export const SAMPLE_DOC_TEXT = `# AetherCloud Enterprise Security, Compliance & SLA Policy (v3.2)

Effective Date: January 15, 2026 | Document Classification: Customer-Facing Enterprise Standard

## 1. Service Level Agreement (SLA) & Availability Commitments
AetherCloud guarantees a Monthly Uptime Percentage of **99.99%** for all Production Enterprise tier workspaces, API gateways, and managed vector-routing endpoints. Scheduled maintenance windows are announced at least 7 calendar days in advance via the Enterprise Status Portal and are excluded from downtime calculations provided they occur between 02:00 and 05:00 UTC on Sundays and do not exceed 60 minutes per quarter.

If AetherCloud fails to meet the 99.99% Monthly Uptime Percentage commitment in any billing month, eligible Enterprise customers may claim Service Credits according to the following schedule:
- **99.90% to 99.989%**: 10% of monthly recurring platform fees.
- **99.00% to 99.899%**: 25% of monthly recurring platform fees.
- **Below 99.00%**: 50% of monthly recurring platform fees.

Service Credit claims must be submitted in writing via the Enterprise Support Portal within **30 calendar days** following the end of the affected billing month. Total Service Credits issued in any single billing period are capped at 50% of the customer's monthly recurring fee and serve as the sole and exclusive remedy for service unavailability.

## 2. Incident Response & Support Tiers
AetherCloud operates a 24/7/365 Follow-the-Sun Site Reliability Engineering (SRE) and Security Operations Center (SOC) staffed across San Francisco, Dublin, and Singapore. Incidents are classified into four severity levels with guaranteed initial response and status cadence targets:
- **Severity 1 (P1 - Critical Production Outage or Active Security Breach)**: Initial human engineer response within **15 minutes**, with continuous updates every 30 minutes until mitigation.
- **Severity 2 (P2 - Severe Degradation / Major Feature Unavailable)**: Initial response within **1 hour**, with updates every 2 hours.
- **Severity 3 (P3 - Minor Functional Impact / Non-Critical Bug)**: Initial response within **4 business hours**.
- **Severity 4 (P4 - General Guidance / Feature Request)**: Initial response within **1 business day**.

Every P1 incident triggers a mandatory Blameless Post-Incident Review (PIR) delivered to affected Enterprise accounts within **5 business days** of resolution, detailing root cause, timeline, and preventative remediation controls.

## 3. Data Encryption & Key Management
All customer data is encrypted both in transit and at rest using FIPS 140-3 validated cryptographic modules:
- **In Transit**: All external and inter-service API traffic enforces **TLS 1.3** with Perfect Forward Secrecy (ECDHE) and HSTS preloading. Legacy TLS 1.0, 1.1, and 1.2 cipher suites are disabled at the edge load balancer.
- **At Rest**: Persistent block storage, object stores, backup snapshots, and vector index shards are encrypted using **AES-256-GCM**.
- **Customer-Managed Keys (CMK / BYOK)**: Enterprise Plus accounts may enable Customer-Managed Keys backed by AWS KMS or GCP Cloud KMS with automated 90-day key rotation. Revoking a CMK immediately halts plaintext decryption across all active inference and storage nodes within 60 seconds.

## 4. Access Control, Identity & Zero-Trust Architecture
AetherCloud enforces strict Role-Based Access Control (RBAC) and Zero-Trust network segmentation across all production environments:
- **Enterprise SSO & Provisioning**: SAML 2.0 and OIDC Single Sign-On (Okta, Microsoft Entra ID, Ping Identity) with SCIM 2.0 automated user provisioning and deprovisioning.
- **Multi-Factor Authentication (MFA)**: Hardware-backed FIDO2/WebAuthn MFA is mandatory for all AetherCloud internal engineers accessing production jump hosts.
- **Production Access**: Engineers have zero standing privileges in customer data planes. Just-In-Time (JIT) ephemeral credentials expire automatically after **2 hours** and require peer approval plus ticket linkage.
- **Audit Logging**: Immutable, cryptographically signed audit logs (covering authentication events, RBAC changes, API key creation, and data exports) are retained for **365 days** and can be streamed in real time to customer SIEMs (Splunk, Datadog, Sentinel) via OpenTelemetry or AWS S3.

## 5. Business Continuity, Backups & Disaster Recovery
AetherCloud maintains active-active multi-availability-zone (Multi-AZ) deployments in each primary region (US-East, EU-Central, AP-Southeast) with automated cross-region encrypted replication:
- **Recovery Time Objective (RTO)**: **2 hours** for full regional failover of core control-plane and data-plane services.
- **Recovery Point Objective (RPO)**: **15 minutes** via continuous write-ahead log (WAL) streaming and incremental snapshots.
- **Backup Retention**: Automated daily snapshots are retained for **35 days** in an air-gapped, immutable object vault protected by Object Lock (WORM).
- **DR Testing**: Full regional failover drills are executed semi-annually, with summary attestation reports made available to Enterprise customers under NDA.

## 6. Compliance, Certifications & Privacy
AetherCloud undergoes independent third-party audits and maintains the following compliance attestations:
- **SOC 2 Type II** (Security, Availability, and Confidentiality Trust Services Criteria), audited annually with zero open material exceptions.
- **ISO/IEC 27001:2022** and **ISO/IEC 27701** (Privacy Information Management).
- **GDPR & CCPA**: Standard Contractual Clauses (SCCs) and Data Processing Addendums (DPAs) are incorporated by default. Customer data is never used to train foundation models or shared with third-party sub-processors for advertising.
- **HIPAA**: Business Associate Agreements (BAAs) are available for Enterprise Healthcare workloads deployed in dedicated US-HIPAA isolated clusters.

## 7. Security Incident & Breach Notification
In the event of a confirmed Security Incident affecting unencrypted or unauthorizedly accessed Customer Data, AetherCloud will notify designated Customer Security Contacts without undue delay and no later than **48 hours** after confirmation (strictly ahead of the 72-hour GDPR supervisory notification window). Initial notifications include affected resource identifiers, preliminary scope, containment actions taken, and a dedicated Incident Commander contact channel.

## 8. Vulnerability Management & Penetration Testing
AetherCloud conducts continuous automated static (SAST), dynamic (DAST), and software composition analysis (SCA) scanning on every pull request, alongside daily container image vulnerability scans:
- **Critical CVEs (CVSS >= 9.0)**: Patched and deployed within **24 hours**.
- **High CVEs (CVSS 7.0–8.9)**: Patched within **7 calendar days**.
- **Medium CVEs (CVSS 4.0–6.9)**: Patched within **30 calendar days**.
Independent CREST-accredited third-party penetration tests are performed every **6 months**, and executive summary letters are downloadable from the AetherCloud Trust Center.

## 9. Data Retention, Residency & Offboarding
Customers select their primary data residency region (United States, European Union, or Singapore) at workspace creation; cross-border data transfers outside the selected region are blocked at the routing layer unless explicitly enabled by an Organization Owner. Upon contract termination or written deletion request, AetherCloud permanently purges all primary customer records and vector embeddings within **30 calendar days**, and purges encrypted backup snapshots on their natural 35-day immutable lifecycle, providing a formal Certificate of Data Destruction upon request.
`;

export const SUGGESTED_QUESTIONS = [
  {
    label: "SLA & Service Credits",
    question: "What is the monthly uptime SLA, and how are service credits calculated and claimed?",
    isOutOfScope: false,
  },
  {
    label: "Encryption & CMK",
    question: "What encryption standards are used in transit and at rest, and how does BYOK/CMK revocation work?",
    isOutOfScope: false,
  },
  {
    label: "RTO, RPO & Breach Notice",
    question: "What are the RTO/RPO targets for disaster recovery, and within how many hours are security breaches reported?",
    isOutOfScope: false,
  },
  {
    label: "Out-of-Scope (Abstention Test)",
    question: "What is AetherCloud's parental leave policy and annual employee wellness stipend?",
    isOutOfScope: true,
  },
];
