# Design: Real-Time Payments Lakehouse

One visual identity for the app (`app/`, `components/`) and the landing page (`docs/index.html`).

## Idea
A payments operations floor at night: a dark control-room console where the only bright things are
the signals that matter. Payment rails read like lanes on a tape: each rail has its own steady
color, and anything abnormal shows in amber (watch) or coral (breach). The console is dark first,
with a light "day shift" scheme for readers who prefer it.

## Brand
- **Name:** "Real-Time Payments Lakehouse", the plain pack name. No invented product brand.
- **Fictional operator:** Northwind Payments. Merchants use coined names (for example Quillmarsh
  Digital, Vantorel Market) checked against real firms.
- **Mark:** three horizontal lanes in a rounded square; the middle lane carries a pulse (a stream
  of events crossing a lake of open tables). Inline SVG in `components/Mark.tsx` and the landing page.

## Palette (dark is the default)
| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0B0F14` | `#F4F3EE` | page |
| `--panel` | `#121821` | `#FFFFFF` | cards |
| `--panel-2` | `#18202B` | `#ECEBE4` | table heads, insets |
| `--line` | `#243040` | `#D9D6CC` | borders, grid |
| `--ink` | `#E6EDF5` | `#141A22` | text |
| `--ink-2` | `#9AA9BA` | `#4E5B69` | secondary text |
| `--signal` | `#36D3C5` | `#08655D` | brand, live, links |
| `--watch` | `#F3B33D` | `#855200` | thresholds, warnings |
| `--breach` | `#FF6F61` | `#B4362A` | breaches, failures |
| `--ok` | `#5BD48A` | `#1D7A45` | approvals, healthy |

Rail colors (charts only): Card `#7AA7FF`, Instant `#36D3C5`, ACH `#C792EA`, Wallet `#F3B33D`,
Wire `#8FA3B8`. Body text and accent pairs were checked for WCAG AA in both schemes.

## Type
IBM Plex Sans for UI text and IBM Plex Mono for every number, timestamp and identifier, so
figures line up like a tape. Loaded with `next/font` (self-hosted; no CDN). Tabular figures everywhere.

## Layout
- Top bar: mark, title, horizontal tabs (Monitor, Pipeline, Incidents, Ask), a UTC clock and the
  Sample/Live switch. No sidebar, unlike most catalog packs. On phones the tabs become a scrolling strip.
- Monitor leads with a "tape" strip of rail tiles (one per rail, color-keyed lane bar), then
  KPIs, then charts. Incidents is a list with a detail drawer. Pipeline is a left-to-right flow diagram
  (producer, pipe, Iceberg table, Dynamic Tables, Alert) whose nodes hold live metrics.

## Motion
- A soft pulse on the Live dot and on the newest minute of each chart while auto-refresh runs.
- Numbers cross-fade when they change; no bouncing counters. Skeleton bars while loading.
- `prefers-reduced-motion` turns off pulses and fades.

## What it avoids from live packs
No sidebar navigation, no warm paper or oat tones, no serif headings, no gradient hero. The landing
page uses the same dark console look and lane mark rather than a light marketing layout.

## Phones and accessibility
- No horizontal page scroll at 390px. The four tabs fit the strip at 390 (tighter gaps below `sm`).
- Tables are tables from `md`. Below `md` each row becomes a short block of labelled values
  (top merchants, Snowpipe Streaming channels, Dynamic Tables, and tables in Ask answers), so no
  number hides behind horizontal scroll. Code blocks (SQL, pipe definition) may still scroll.
- Every dialog (today, the Live-setup help) uses `useDialogKeys` (`lib/use-dialog-keys.ts`):
  Escape closes it, focus moves into it, and focus returns to the control that opened it.
- Everything clickable is a real `button` or link; there are no hover-only hints.
- Smallest text is 11px (eyebrows, pills, table heads). `--ink-2` and the accent tokens meet WCAG AA
  on `--panel` and `--panel-2` in both schemes; if a token changes, darken it in light (lighten in
  dark) and keep the hue.
- Before a PR: run the detector at 1440x900 and 390x844 on each screen, walk the four screens at
  both widths using the keyboard once, then `npm run build:example && npm run capture`.
