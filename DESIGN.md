# DESIGN.md: Notification Gateway Admin Console

## Design Read
Multi-tenant operations console for backend engineers and operators managing WhatsApp (WAHA) and Email notification delivery, in an **Industrial Dispatch / Editorial Technical** style.

Dial: ENERGY 2 / RHYTHM 2 / MOTION 1

## Visual Direction & Reasons (R-31)
- **Theme (R-21, R-34):** Ships with both **Light (Warm Paper)** and **Dark (Warm Obsidian)** modes via a persistent theme toggle. Warm stone/obsidian neutrals avoid the sterile pure-white or generic cold `slate-950` AI default.
- **Palette (R-01, R-29):** 2 core warm neutrals + 1 deliberate accent (**Signal Teal**: `#0F766E` in light, `#2DD4BF` in dark) reserved for active navigation, primary actions, and focus rings. Semantic status colors (emerald/amber/crimson) are used strictly for real delivery/session states.
- **Typography (R-06):** **Plus Jakarta Sans** for crisp Indonesian/Latin UI legibility paired with **IBM Plex Mono** for API keys, phone numbers, job IDs, and curl/fetch snippets.
- **Geometry (R-11, R-12):** Sharp, deliberate radii (`6px` controls/panels, `4px` status tags) with flat hairline borders instead of pill-everything or floating shadows.
- **Layout (R-05, C-3):** Grouped left operations rail on desktop (collapsible sheet/bar on mobile) and task-driven asymmetric views (2-column WAHA session + QR stage, 2-column Test Playground form + live dispatch preview, dense operational Delivery Logs table).
- **Glassmorphism (R-10):** None (`backdrop-blur` removed; solid surfaces maintain clear hierarchy and readability).
