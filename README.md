# AyuPramana

A prototype clinical trial management system (CTMS) for Ayurveda research, with safety reporting at its centre.

**[Live demo](https://ayupramana-ctms.vercel.app)** · choose **View as guest** to explore in read-only mode.

> All trials, participants and safety cases are fictional. This is a prototype, not a validated clinical system.

## The name

**Ayu** (Sanskrit *āyus*, "life", as in Ayurveda) + **Pramana** (*pramāṇa*, "proof" or "a valid means of knowledge"). The idea is evidence for Ayurveda, backed by records that can be checked.

## The problem

Built around a Smart India Hackathon problem statement (AIIA Clinical Trials Dashboard): how can an Ayurveda trial team track safety reporting, ethics review and study records in one place?

## What it does

- Records serious adverse events (SAEs) and tracks 24-hour, 14-day and 30-day timelines, modelled on the New Drugs and Clinical Trials Rules 2019
- Keeps an audit trail of changes to safety cases
- Shows a dashboard with role-specific tasks and live updates
- Lists trials, participants, ethics opinions and reports
- Exports a case as FHIR R4, and form-submitted cases as an SDTM-style adverse event CSV

## Roles

Principal Investigator, Study Coordinator, Pharmacovigilance, Monitor, Ethics Committee, Administrator, Regulator and a read-only Guest. Sign-in and row-level security in the database control who can read and change records.

## Built with

HTML and JavaScript · PostgreSQL on Supabase (authentication, row-level security) · hosted on Vercel

## Limitations

- Not validated, and not claimed to be GCP-compliant
- FHIR and CDISC conformance have not been tested
- Not connected to CTRI, CDSCO or any ethics committee
- Some page content, such as individual trial pages, is static
- The access table describes a design; not every permission in it is enforced

## Author

**Sanjana Bagade**, final-year B.Pharm student, University of Mumbai · [LinkedIn](https://linkedin.com/in/sanjanabagade)
