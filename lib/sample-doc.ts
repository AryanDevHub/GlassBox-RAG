export const SAMPLE_DOC_TITLE = "AetherCloud Enterprise Security & SLA Policy (v3.2)";
export const SAMPLE_DOC_SOURCE = "aethercloud-security-sla-v3.2.md";

export const SAMPLE_DOC_TEXT = `# AetherCloud Enterprise Security, Compliance & SLA Policy (v3.2)

Effective Date: January 15, 2026 | Document Classification: Customer-Facing Enterprise Standard | Policy Owner: Chief Information Security Officer (CISO)

This policy governs all Production Enterprise, Enterprise Plus, and Regulated Healthcare workspaces operated by AetherCloud Inc. It defines binding uptime commitments, incident response SLAs, cryptographic key controls, zero-trust identity enforcement, disaster recovery objectives, vulnerability remediation windows, and data offboarding guarantees.

## 1. Service Level Agreement (SLA) & Availability Commitments
AetherCloud guarantees a Monthly Uptime Percentage of **99.99%** for all Production Enterprise tier workspaces, API gateways, and managed vector-routing endpoints. Availability is measured at 1-minute intervals across at least three independent external synthetic probes per primary region. Downtime is defined as any period during which the core API gateway returns HTTP 5xx error rates exceeding 5.0% for five consecutive minutes. Exclusions apply only to force majeure events, customer-misconfigured IAM policies, or customer-initiated workspace suspensions.

Scheduled maintenance windows are announced at least **7 calendar days** in advance via the Enterprise Status Portal and RSS/webhook feeds. Scheduled maintenance is excluded from downtime calculations provided it occurs between 02:00 and 05:00 UTC on Sundays and does not exceed **60 minutes** per calendar quarter. Emergency security patching outside this window is treated as excused downtime only when required to mitigate an actively exploited zero-day vulnerability (CVSS >= 9.5).

If AetherCloud fails to meet the 99.99% Monthly Uptime Percentage commitment in any billing month, eligible Enterprise customers may claim Service Credits according to the following tiered schedule:
- **99.90% to 99.989%**: 10% of monthly recurring platform fees.
- **99.00% to 99.899%**: 25% of monthly recurring platform fees.
- **Below 99.00%**: 50% of monthly recurring platform fees.

Service Credit claims must be submitted in writing via the Enterprise Support Portal within **30 calendar days** following the end of the affected billing month, accompanied by request timestamps and workspace IDs. Total Service Credits issued in any single billing period are capped at **50%** of the customer's monthly recurring fee and serve as the sole and exclusive remedy for service unavailability. Credits are applied automatically to the next invoice and cannot be redeemed for cash refunds.

## 2. Incident Response & Support Tiers
AetherCloud operates a 24/7/365 Follow-the-Sun Site Reliability Engineering (SRE) and Security Operations Center (SOC) staffed across San Francisco, Dublin, and Singapore. Automated anomaly detectors page on-call primary and secondary engineers simultaneously via PagerDuty within 30 seconds of threshold breach, and status updates are published automatically to customer-subscribed Slack channels and webhook endpoints.

Incidents are classified into four severity levels with guaranteed initial human response and status cadence targets:
- **Severity 1 (P1 - Critical Production Outage or Active Security Breach)**: Initial human engineer response within **15 minutes**, with continuous updates every 30 minutes until mitigation and dedicated Slack/Zoom war-room bridge access for Enterprise Plus accounts.
- **Severity 2 (P2 - Severe Degradation / Major Feature Unavailable)**: Initial response within **1 hour**, with updates every 2 hours until restored.
- **Severity 3 (P3 - Minor Functional Impact / Non-Critical Bug)**: Initial response within **4 business hours**, with daily status updates.
- **Severity 4 (P4 - General Guidance / Feature Request)**: Initial response within **1 business day**.

Every P1 incident triggers a mandatory Blameless Post-Incident Review (PIR) delivered to affected Enterprise accounts within **5 business days** of resolution. The PIR documents root cause, contributing factors, detection latency, blast radius, and time-bound preventative engineering controls tracked to completion by Engineering Leadership. Customers may also request a live architecture review with the assigned Principal SRE.

## 3. Data Encryption & Key Management
All customer data is encrypted both in transit and at rest using FIPS 140-3 validated cryptographic modules and hardware security modules (HSMs). Key material is strictly separated from encrypted storage volumes and never written to application logs, telemetry pipelines, or crash dumps.

- **In Transit**: All external and inter-service API traffic enforces **TLS 1.3** with Perfect Forward Secrecy (ECDHE-P256 / X25519), AEAD cipher suites (TLS_AES_256_GCM_SHA384), and HSTS preloading (max-age=63072000). Legacy TLS 1.0, 1.1, and 1.2 cipher suites are disabled at the edge load balancer. Mutual TLS (mTLS) with short-lived SPIFFE/SPIRE X.509 certificates is enforced for all internal service-to-service mesh traffic.
- **At Rest**: Persistent block storage, object stores, backup snapshots, and vector index shards are encrypted using **AES-256-GCM** with envelope encryption (unique per-tenant Data Encryption Keys wrapped by a regional Key Encryption Key).
- **Customer-Managed Keys (CMK / BYOK)**: Enterprise Plus accounts may enable Customer-Managed Keys backed by AWS KMS or GCP Cloud KMS with automated **90-day** key rotation. Revoking a CMK immediately halts plaintext decryption across all active inference and storage nodes within **60 seconds** by purging in-memory DEK caches and rejecting new unwrap calls. Key usage telemetry is streamed directly to customer CloudTrail or Cloud Audit Logs.

## 4. Access Control, Identity & Zero-Trust Architecture
AetherCloud enforces strict Role-Based Access Control (RBAC), Attribute-Based Access Control (ABAC), and Zero-Trust network segmentation across all production environments. Network micro-segmentation ensures tenant workloads cannot initiate lateral east-west connections across VPC boundaries.

- **Enterprise SSO & Provisioning**: SAML 2.0 and OIDC Single Sign-On (Okta, Microsoft Entra ID, Ping Identity, OneLogin) with SCIM 2.0 automated user provisioning, group-to-role mapping, and instant deprovisioning upon employee offboarding.
- **Multi-Factor Authentication (MFA)**: Hardware-backed FIDO2/WebAuthn MFA is mandatory for all AetherCloud internal engineers accessing production jump hosts, bastion clusters, and cloud consoles. SMS/voice OTP is prohibited for internal privileged access.
- **Zero Standing Privileges (JIT)**: Engineers have zero standing privileges in customer data planes. Just-In-Time (JIT) ephemeral credentials expire automatically after **2 hours** and require peer approval from a second staff engineer plus an active incident or change-management ticket linkage.
- **Audit Logging**: Immutable, cryptographically signed audit logs (covering authentication events, RBAC changes, API key creation, query metadata, and data exports) are retained for **365 days** in append-only storage and can be streamed in real time to customer SIEMs (Splunk, Datadog, Microsoft Sentinel) via OpenTelemetry or AWS S3.

## 5. Business Continuity, Backups & Disaster Recovery
AetherCloud maintains active-active multi-availability-zone (Multi-AZ) deployments in each primary region (US-East, EU-Central, AP-Southeast) with automated cross-region encrypted replication to a geographically paired secondary region separated by at least 400 kilometers.

- **Recovery Time Objective (RTO)**: **2 hours** for full regional failover of core control-plane and data-plane services, including DNS traffic shifting and read-replica promotion.
- **Recovery Point Objective (RPO)**: **15 minutes** via continuous write-ahead log (WAL) streaming and incremental object-store snapshots.
- **Backup Retention & Immutability**: Automated daily snapshots are retained for **35 days** in an air-gapped, immutable object vault protected by Object Lock (WORM - Write Once Read Many) in Compliance Mode, preventing deletion even by root cloud administrators.
- **DR Testing**: Full regional failover drills are executed **semi-annually** (every 6 months) in production-equivalent staging clusters, with summary attestation reports and measured RTO/RPO timings made available to Enterprise customers under NDA.

## 6. Compliance, Certifications & Privacy
AetherCloud undergoes independent third-party audits conducted by AICPA-accredited and ISO-certified assessors and maintains the following active compliance attestations:
- **SOC 2 Type II** (Security, Availability, and Confidentiality Trust Services Criteria), audited annually with zero open material exceptions. Reports cover a rolling 12-month observation window and are accompanied by a signed bridge letter for mid-cycle enterprise procurement reviews.
- **ISO/IEC 27001:2022** (Information Security Management System), **ISO/IEC 27701** (Privacy Information Management System), and **ISO/IEC 27017** (Cloud-Specific Security Controls).
- **GDPR & CCPA**: Standard Contractual Clauses (SCCs) and Data Processing Addendums (DPAs) are incorporated by default into all Enterprise Master Services Agreements. Customer data, prompts, retrieved chunks, and vector embeddings are **never** used to train foundation models or shared with third-party sub-processors for advertising. Data Subject Access Requests (DSARs) submitted through the Privacy Portal are fulfilled within 10 business days.
- **HIPAA**: Business Associate Agreements (BAAs) are available for Enterprise Healthcare workloads deployed in dedicated US-HIPAA isolated clusters with strict PHI logging redaction, dedicated KMS key rings, and automatic session timeout enforcement after 15 minutes of inactivity.

## 7. Security Incident & Breach Notification
AetherCloud maintains a formal Computer Security Incident Response Team (CSIRT) governed by NIST SP 800-61 Rev. 2 guidelines. All security telemetry, endpoint detection alerts (EDR), and intrusion detection logs are correlated in real time across our global SIEM pipeline.

In the event of a confirmed Security Incident affecting unencrypted or unauthorizedly accessed Customer Data, AetherCloud will notify designated Customer Security Contacts without undue delay and no later than **48 hours** after confirmation—strictly ahead of the 72-hour GDPR supervisory notification window. Initial notifications include:
1. Affected workspace identifiers, cloud regions, and UTC timestamps.
2. Preliminary scope of impacted records, namespaces, or API keys.
3. Immediate containment and credential-revocation actions taken by CSIRT.
4. A dedicated Incident Commander contact channel for bi-hourly briefings until full eradication.

AetherCloud preserves forensic disk images, VPC flow logs, and immutable audit trails for at least **180 days** following incident closure to support customer regulatory inquiries and external forensic audits.

## 8. Vulnerability Management & Penetration Testing
AetherCloud embeds automated security gates into every stage of its Software Development Life Cycle (SDLC). Every pull request undergoes mandatory static application security testing (SAST), software composition analysis (SCA) for supply-chain dependencies, secrets scanning, and dynamic application security testing (DAST) in ephemeral preview environments, alongside daily container image vulnerability scans across all production registries.

Remediation SLAs are strictly enforced by CVSS v3.1 severity:
- **Critical CVEs (CVSS >= 9.0)**: Patched and deployed within **24 hours**, with emergency hotfix rollouts bypassing standard release freezes.
- **High CVEs (CVSS 7.0–8.9)**: Patched within **7 calendar days**.
- **Medium CVEs (CVSS 4.0–6.9)**: Patched within **30 calendar days**.
- **Low CVEs (CVSS < 4.0)**: Triaged and scheduled in the next quarterly maintenance release.

Independent CREST-accredited third-party penetration tests (covering external APIs, multi-tenant namespace isolation, authentication flows, and cloud IAM boundaries) are performed every **6 months**. Executive summary attestation letters are downloadable directly from the AetherCloud Trust Center, and full redacted findings reports are shared under mutual NDA. AetherCloud also operates a private coordinated vulnerability disclosure (CVD) bug bounty program with 24-hour triage SLAs.

## 9. Data Retention, Residency & Offboarding
Customers select their primary data residency region (United States us-east-1, European Union eu-central-1, or Singapore ap-southeast-1) at workspace creation. Cross-border data transfers outside the selected region are blocked at the routing layer unless explicitly enabled by an Organization Owner for multi-region replication. All vector shards, object storage buckets, and log sinks remain pinned to the chosen regional boundary.

Upon contract termination or written deletion request by an Organization Owner, AetherCloud executes a two-phase cryptographic purge:
1. All primary customer records, uploaded source documents, and vector index namespaces are permanently purged within **30 calendar days**.
2. Encrypted backup snapshots age out and are cryptographically shredded on their natural **35-day** immutable WORM lifecycle.
A formal **Certificate of Data Destruction** signed by the VP of Infrastructure is provided upon request within 5 business days of final purge completion.

## 10. API Rate Limits, Sub-Processors & Governance
To protect multi-tenant fairness and prevent noisy-neighbor degradation, AetherCloud enforces token-bucket rate limiting at the edge API gateway:
- **Ingestion Endpoints (/v1/ingest)**: Up to **600 requests/minute** per Enterprise workspace with burst tolerance up to 1,000 requests/minute and per-document payload caps of 10 MB for client-extracted documents.
- **Query & Rerank Endpoints (/v1/query)**: Up to **1,200 requests/minute** per Enterprise workspace with automatic Retry-After headers on HTTP 429 responses and per-stage latency telemetry headers.

AetherCloud maintains an up-to-date public Sub-Processor Registry on the Trust Center and provides **30 calendar days** advance email notice to subscribed customers before onboarding any new sub-processor that processes Customer Data. Customers may object in writing within 15 calendar days on reasonable data-protection grounds, and Enterprise Legal teams review all sub-processor DPAs annually.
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
