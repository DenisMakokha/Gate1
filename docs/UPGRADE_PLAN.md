# Gate 1 — Upgrade Implementation Plan

**Status:** Planned. Nothing in this plan is implemented yet. Work starts only after the owner approves Phase 0.

**Scope of this document:** the index and the decisions. The detail lives in the section files under `docs/upgrade/`.

---

## 1. What we are building

Gate 1 stays the Editors department's media-operations platform, built on the code already in this repository. The upgrade moves the server from the cloud to a NAS at the venue, makes the editor's critical path fast and safe, and gives admins and group leaders live sight of every clip.

The editor journey, as agreed:

1. **Card in.** Popup: "SD-014 · 10 clips · 58 GB · about 11 min" → **Copy all**. (The time is the measured rate of this card and reader: about 4 minutes with UHS-II equipment, 11 with UHS-I, 28 on a USB 2.0 reader.)
2. **Copy.** One pass from the card, hashed on the fly, written to the editor's working folder.
3. **Verify.** Each local copy is re-read and compared. Agent and server both confirm.
4. **Clear card.** Offered as soon as the local copy is verified. Only ingested files are deleted; folders and camera files stay; never formatted.
5. **Card out.** Recording continues. Nothing uploads yet.
6. **Tag.** Player and form open; Save renames the clip, logs it and queues it; Back returns to an earlier clip to update it.
7. **Sync.** Only renamed clips upload. The server re-hashes, stores the file in the editor's folder on the NAS and marks it verified.

## 2. Decisions locked with the owner

| ID | Decision |
|---|---|
| D-01 | **Base:** this repository (Laravel, Electron agent, React dashboard, Expo app). The `~/gate1` monorepo is a reference only. The v3.0 handoff is a source of ideas, not a contract. |
| D-02 | **Topology:** the NAS is the server. Gate 1 runs in Docker on it and masters are stored on its disks. Internet is optional. |
| D-03 | **Scope:** evolve in place. Existing roles and features stay. One role is added: `broadcast`. |
| D-04 | **Encryption:** app-level encryption and meeting lock come after the pilot. Now: OS disk-encryption check plus safe local cleanup. |
| D-05 | **Platforms:** the agent supports Windows, macOS and Linux. |
| D-06 | **Copy:** the agent performs the copy. Manual copies are still detected. |
| D-07 | **Card clearing:** offered after the **local** copy is verified, because cards go straight back to the cameras. Two hashes must agree first. |
| D-08 | **Sync rule:** **only renamed (tagged) clips are synchronized.** Discarded clips are never uploaded. |
| D-09 | **Close-out:** undecided clips (neither renamed nor discarded) are closed by a check at meeting end, never by automatic upload. Uploading untagged footage requires an explicit admin action. |
| D-10 | **Oversight:** admins and leaders see live counts per editor and group: loaded, renamed, not yet renamed, syncing, synced, and exceptions. |
| D-11 | **Tagging trigger:** saving the form renames and queues. Renames made by hand in the file manager are detected and confirmed in the app. |
| D-12 | **NAS layout:** one folder per editor per meeting, named by ID. Filenames carry a unique clip code. The server creates folders; agents never mount shares. |

## 3. How to read this plan

| File | Contents |
|---|---|
| [01-architecture.md](upgrade/01-architecture.md) | Target architecture, components, deployment, simplifications |
| [02-data-model.md](upgrade/02-data-model.md) | Every table and column added or changed, and the state machines |
| [03-api.md](upgrade/03-api.md) | Every endpoint added or changed, with payloads and errors |
| [04-editor-agent.md](upgrade/04-editor-agent.md) | Agent modules, screens, flows, cross-platform work, packaging |
| [05-oversight.md](upgrade/05-oversight.md) | Live metrics, definitions, views, alerts, close-out |
| [06-infrastructure-security-testing.md](upgrade/06-infrastructure-security-testing.md) | NAS deployment, TLS, backup, security controls, tests, acceptance |
| [07-delivery-plan.md](upgrade/07-delivery-plan.md) | Phases, work packages, tasks, gates, estimates, risks |
| [08-design-system-and-ux.md](upgrade/08-design-system-and-ux.md) | Design system, voice, engagement, screens per role, decisions for the owner |

## 4. Phases at a glance

| Phase | Outcome | Working days |
|---|---|---|
| **0. Stabilize and secure** | Known security holes closed, broken pipelines repaired, tests and CI exist | 20 |
| **1. Venue NAS and storage core** | Server runs on the NAS; uploads, storage, proxies and playback work; the design foundations and the dashboard in the new look | 24 |
| **2. Onboarding, copy, clear** | Agent installs on three operating systems; card-to-verified-copy and card clearing work; the agent's screens in the new look | 30 |
| **3. Tagging and sync** | Tag-while-listening workspace; renamed clips sync to the NAS | 18 |
| **4. Live oversight** | Admins and leaders see per-editor and per-group counts live, plus exceptions | 12 |
| **5. Broadcast library** | Broadcast searches, previews and downloads tagged clips | 10 |
| **6. Close-out, backup, lifecycle** | Meeting close-out check, drive replicas, safe local cleanup, removal requests | 16 |
| **7. Hardening and pilot** | Load and failure drills, security review, UAT, pilot | 11, then the pilot |

Each phase ends at a gate that must pass with evidence before the next starts. The days are built up work package by work package in [07-delivery-plan.md](upgrade/07-delivery-plan.md), for one implementer, excluding waiting for owner decisions and hardware.

**In total: about 141 working days, seven months for one implementer**, or about four and a half to five months with two (server and infrastructure in parallel with the agent). The editor's complete path, card in to synced, exists at the end of Phase 3: about week 18 alone, or week 12 with two.

## 5. Non-goals for this upgrade

- No FastAPI or Tauri rewrite. No new repository.
- No app-level encryption or meeting lock (after the pilot).
- No mobile work. The Expo app is frozen until web and desktop are stable.
- No PIN login, two-factor, AI suggestions, QR scanners, archive tiers, or standby-server automation.
- No staging boxes per group. One NAS is the server.

## 6. What the owner still needs to provide or decide

| # | Item | Needed by |
|---|---|---|
| 1 | NAS make and model, and the venue switches (to confirm Docker, 10GbE and CPU) | Before Phase 1 |
| 2 | Cameras and card types (decides the copy-speed recipe) | Before Phase 2 |
| 3 | Whether editors' machines have SSDs | Before Phase 2 |
| 4 | TLS on the LAN: internal certificate (recommended) or plain HTTP | Before Phase 1 |
| 5 | Filename convention: keep `FULLNAME_AGE_CONDITION_REGION` plus clip code (default), or a case-ID template | Before Phase 3 |
| 6 | Code-signing certificates now, or unsigned for the pilot | Before Phase 2 |
| 7 | Card labelling scheme and who registers cards | Before Phase 2 |
| 8 | Policy values: retention days, escalation minutes, session timeout | Before Phase 6 |
| 9 | Pilot date and venue | Before Phase 7 |
| 10 | Make the GitHub repository private; change the production admin password if still the documented one | Now |
| 11 | Legal review under Kenya's Data Protection Act before real footage | Before Phase 7 |
| 12 | Fate of the cloud instance at `gate1.cloud` (keep as test environment, or retire) | Before Phase 1 |

## 7. Why this plan exists

The earlier study of this repository found one unauthenticated account-takeover path, several core pipelines that cannot work as written (media sync, token refresh, backup records, deletion, notifications), no automated tests, and a CI pipeline that has never run. This plan fixes those first, then adds the agreed workflows on a sound base. The findings and their evidence are summarised in [07-delivery-plan.md](upgrade/07-delivery-plan.md), section 2.
