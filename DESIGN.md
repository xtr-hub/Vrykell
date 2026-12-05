---
version: alpha
name: Vrykell
description: A compact terminal workbench with quiet chrome, readable command output and precise blue actions.
colors:
  primary: "#2C67C5"
  favorite: "#F5C400"
  dark-canvas: "#202020"
  dark-card: "#303030"
  dark-field: "#3C3C3C"
  dark-text: "#EBEDF0"
  light-canvas: "#FAFBFC"
  light-toolbar: "#EBEEF2"
  light-card: "#E7E9EB"
  light-field: "#FFFFFF"
  light-text: "#242B30"
typography:
  sans:
    fontFamily: "var(--font-ui)"
    fontSize: "14px"
  mono:
    fontFamily: "var(--font-mono)"
    fontSize: "14px"
rounded:
  DEFAULT: "10px"
  block: "14px"
spacing:
  small: "4px"
  control-gap: "8px"
  content-gap: "12px"
  section: "16px"
components:
  compact-action:
    height: "28px"
  opacity-track:
    height: "4px"
  opacity-thumb:
    size: "12px"
---

# Design System

A child conversation docks its return action in the same full-width bottom row as a running terminal.

## Overview

Titlebar background actions use the shared context menu: restore, move, resize, minimize, maximize, pin and close. Native window state controls availability; interactive titlebar controls keep their own interactions. Close uses the existing native close request and its unsaved-work protection.

All four functional workspaces use the same layout-owning tab and scoped group model. `GroupedTabList` owns group cards, reorder feedback, rename input, action menus, color footers and confirmation dialogs. `WorkspacePaneCanvas` owns split geometry, placement and responsive fitting in every scope. Domain providers supply resource presentation and creation tools; they do not add their own group or pane treatment. A resource-picker selection opens or selects the owning container; split placement is an explicit action. Group deletion closes/deletes every member after all guards complete; archive remains a separate history-preserving action.

Each common-workspace tab contains its complete pane layout. Switching tabs preserves that layout and each content host. The start page is an empty-state fallback and disappears when a content tab exists. Opening a resource creates or selects its own tab; only an explicit split changes an existing layout. Pane zoom is absent. Existing tab-strip controls own split, merge and move actions; panes do not gain another toolbar. Native and external AI conversations share the side panel using the same live content owners as the main workspace. Neither conversation type adds an execution-target or directory strip above its transcript.

Shell profile identities are owned by `src/ui/icons/shellIcons.tsx`. Both supported command-shell variants use the same blue panel mark. Generic terminal actions use a neutral prompt mark. The blue panel uses theme tokens without document-global gradient identifiers, so hidden copies cannot affect visible icons.

Shell identity accents remain fixed across color schemes: shared stylesheet tokens own the blue panel, green outline and white interior strokes. Theme-dependent text, chart and group colors must not recolor these marks. Typography previews share a bordered surface for editor, terminal and chat samples.

Conversation settings use a persistent non-modal popover, not an action menu. Selecting an option or opening its profile picker does not dismiss the parent; Escape first closes the child. Resource icons reuse profile identities. Compositions use the first pane's content icon with a small circular count badge at the top right, not a separate split icon. Workspace-local splits share the composition canvas without changing navigation domains.

The reference is a compact desktop terminal workbench, not an administrative website or an integrated development environment. Output and editable text carry the screen; navigation and tools stay quiet. The signature is uninterrupted terminal state beside dense, single-line host information.

Classic terminal text entry keeps output painting immediately while smoothing short cursor hides. During a typing burst the mouse pointer stays hidden and passive hover work pauses; a short idle interval or an explicit pointer gesture restores normal interaction. Application mouse reporting and text selection remain independent of this keyboard-focused state.

The audience manages local shells, remote hosts, files and conversations on desktop. English and Chinese interfaces share the same controls and density. There is no inferred market-specific business policy. Current user-provided prototypes govern host density, blue primary actions, yellow favorites and compact menus.

Runtime tokens remain canonical. `src/config/theme/tokens.ts` maps semantic palette properties through `paletteToCssVars`; `src/app/theme.css` defines component aliases and shared geometry. This document records intent rather than generating a second palette. The complete locale-aware font stacks live in `theme.css`; frontmatter records their roles, not replacement font stacks.

## Colors

Both original palettes in `tokens.ts` remain default choices. Palette values in `presets.ts` feed an independent semantic adapter and the same `paletteToCssVars` path; the interface, editor, terminals and native frame share that result. Theme file selections are independent for dark and light, with a small startup cache; explicit custom variables remain the final layer. Names identify palette sources without implying an official application port. Original notices ship with the application.

The additional near-black palette uses a neutral `#1C1C1C` interface canvas and a separate `#111111` terminal background. Structural shades keep equal red, green and blue channels; colored accents retain their semantic roles. Its seed owns both backgrounds through the same semantic adapter.

At the user's explicit request, appearance mode uses the shared sliding `SegmentedControl` instead of the usual settings dropdown. Only the applied mode's color-scheme group is displayed, including when following the system. Rich color-scheme choices use a responsive radio grid: each card previews actual terminal colors, includes a visible checked mark and inset name, and supports roving focus, arrow keys and Home/End. Card previews scope runtime variables to the sample only; labels and focus retain the active application theme. The preview is a selection aid, not a second token system.

Primary actions, selected sidebar navigation icons and range progress use `--primary-action`. Selected top toolbar icons retain the neutral foreground. `--primary-button-bg` and `--primary-button-text` own solid-button contrast. Favorites use `--favorite-color` in both themes and never inherit a muted category color. Host card selection uses the neutral hover surface without a blue border. Status, shell identities, categorical tags and diagnostic colors retain independent semantic tokens.

Host group and tag filters use matching dropdown chips and shared multi-select menus with right-aligned check marks. Creation pickers opened from a context action capture that row's coordinates before the parent closes, rather than relying on the restored document focus. Quick connection remains a bounded centered dialog using the same form cards as host editing.

Local and remote file rows and source-control change rows share the command list's 28 px compact height and inset rounded selection, while preserving tree indentation, multi-selection and row actions.

| Document role | Runtime owner | Consumers |
|---|---|---|
| Primary | `primaryAction` → `--primary-action` → `--primary-button-bg` | Shared primary actions, send, selected action icons, range |
| Favorite | Palette amber → `--favorite-color` | Host, file and history favorite marks |
| Destructive action | `dangerAction` → `--danger-action` → `--control-danger-color` | Shared destructive controls; `dangerActionText` owns filled-button contrast |
| Canvas/card/field | Palette → `--canvas`, `--card-bg`, `--field-bg` | Pages, cards, shared fields |
| Text | Palette → `--text-primary`, `--text-secondary`, `--text-muted` | Shared controls and readable metadata |
| Sliding track/thumb/text | Palette → `--segmented-track`, `--segmented-thumb`, `--segmented-text` | Shared appearance, host-view and authentication controls |

Sliding controls use a 3 px track inset, 26 px minimum buttons and 14 px horizontal label padding at default scale. Default dark track/thumb are `#3A3A3A`/`#626262`; light track/thumb are `#CCD2D9`/`#FFFFFF`. Selected text has an independent contrast-safe token. The thumb measures both axes so wrapped choices and loaded fonts retain alignment; keyboard focus remains separate from the selected appearance.

Additional light schemes use their own surface ratios, stronger boundaries and contrast-adjusted ink; terminal palette text stays readable against the light canvas. Primary-action text and hover colors follow the chosen action surface rather than assuming white labels. Resting panel dividers remain independent of form borders: a low-alpha foreground blends into the adjacent background, with stronger hover and drag feedback retained.

## Typography

Conversation card headings center their text, icons and status badges vertically. Tool names and monospace details share a baseline inside one centered text group. Reasoning and terminal-reference summaries use the same header centering at normal and enlarged chat sizes.

Interface text and host-card connection addresses use a selectable bundled variable sans face through `--font-ui`; terminal output and editor text use the bundled monospaced face through the existing typography tokens. Two interface and three monospaced families are distributed. The default faces cover Chinese and Latin text; terminal resources also cover prompt symbols. Font lists show plain family names, include bundled faces and only offer local alternatives after explicit local-face probes succeed. An explicit system default option selects native interface or monospace fonts instead of bundled faces. Unavailable saved preferences retain the bundled fallback. `src/app/fonts.css` owns local face declarations and `src/config/typography.ts` owns preference resolution. The six compressed font files together stay below 30 MB and load before the application mounts, so the initial terminal and editor measurements use the actual faces. System fonts remain failure and unsupported-script fallbacks. The font and display page owns interface, terminal and editor typography. Labels use `--fs-label` (13 px at default scale), captions use 12 px and body text uses 14 px. Preserve user font scaling and measure clipping at actual display scaling; do not compensate by enlarging every card.

## Layout

First launch opens the terminal between command history and the AI assistant on opaque surfaces. Desktop material is an opt-in appearance setting. Saved workspace layout takes precedence and the sidebar folds at compact widths. Creation menus anchor below the activating control. An inactive tab becomes selected when its drag starts. After crossing the tear-off threshold, the temporary window places its rendered tab at the original grab point. The display work area limits an offscreen grab point. Entering a receiving strip switches to the dragged tab's workspace and selects it for reordering or grouping. Leaving restores the receiving window's previous selection and continues the same gesture. Returning to the original strip closes the temporary window and resumes reordering. Release commits to the current window or strip. Escape cancels the gesture. Dragging a window's only resource moves that window and can join a receiving strip.

The desktop shell owns a bounded content region. Each page owns its own scroller; a table must not impose its layout on an editor or long form. Host filter controls and group chips scroll together inside the host browser. Lists never wrap identity, address, resource metrics or actions onto a second line: truncate or omit secondary information first. Cards may flow into fewer columns.

Compact actions are 28 px high. The shared workspace toolbar uses 32 px targets, the shared control icon size and 2 px gaps, including projected resource tools. The leading tab dropdown and creation actions use 28 px targets. Shared single-line fields and dropdown triggers use compact geometry. Menus stay anchored to their trigger, fit the viewport and scroll internally. The creation picker is a small dropdown with a bounded profile list.

Terminal and external-session creation share the same anchored 304 px dropdown, compact profile rows and bounded list. The all-workspace switcher leads the titlebar tab strip. Tab-toolbar actions have neutral resting states even when their controlled panel is open; hover and keyboard focus remain visible. End-aligned action menus use their measured width. Host forwarding creation reuses the environment-variable add-row treatment.

The leading dropdown has six pixels before the scrollable tabs and the same inset when it starts the Windows titlebar. All four workspaces use the shared downward chevron for the resource list. Opening and creation sit close to the last tab with transparent resting backgrounds and 16 px icons. Detailed symbols use geometry designed for that size. A plus creates a new item and the shared folder mark opens an existing file. Global search is a flat icon and label at the start of the right toolbar group. Narrow windows show its icon and retain its accessible label and shortcut hint. Spacing separates the auxiliary and window controls.

The selected tab and local controls share the workspace content surface. Tabs sit five pixels below the top edge and their curved corners join the toolbar. The hover rectangle of an inactive tab has four rounded corners and paints above the selected tab's curves. Pointer press and drag retain the selected surface and curved corners, and the floating tab meets the toolbar across display scales. Embedded workspace and history controls use more prominent icons and a short, softly blurred lower edge. Only the history controls draw the edge when a history page sits below the workspace row, and an empty tools row draws no edge. Docked panel headings align with the second row and keep their panel's own surface. Group headers keep their colored label without a second backing surface. The top rail and the blank area beside the tabs support window dragging. When the moving tab passes the last slot, creation controls follow the strip edge within the space reserved for tabs. A click selects on release. A drop near the strip rearranges tabs. Cross-window reordering uses the same tab preview, pointer offset and spacing as reordering within a window.

The common workspace has a full-width, reorderable left-navigation row. Terminal, files, conversations and the common workspace share a 38 px titlebar with tabs and a 32 px toolbar for workspace identity and local controls. The titlebar uses 42 px on platforms with native traffic lights. Right auxiliary panels start directly beneath the titlebar and share the available width with the main workspace. Releasing a resize at the collapse threshold closes the panel and retains its last committed width. The local toolbar fits between the measured work area label and pane boundary. It shows every action that fits and scrolls horizontally on overflow. The scrollbar is visually suppressed to preserve the full 32 px button targets inside the toolbar. Wheel, trackpad, and keyboard focus reach overflowed actions. Local search stays among the workspace tools or in the pane that owns it. Tab and pane context menus expose a typed Split tab submenu. Terminal and mixed panes reuse `SplitPaneLayout`, `SplitPaneSurface`, `SplitDivider` and `PlacementOverlay`. Presentation reserves at least 360 px per horizontal pane and 200 px vertically, stacks narrow splits and owns scrolling when height is insufficient. Resource ownership and close guards stay in existing domain stores.

Terminal, editor, conversation and common start pages share a centered icon, title, description and primary actions. Profile and agent choices use their existing anchored pickers. The common workspace presents six actions in a uniform grid with single-line labels.

With resource collection enabled, host tables separate identity, status and each enabled resource metric. Each metric heading aligns to its track's left edge. Missing-value dashes align with the heading text's center; fixed table tracks keep six-pixel value gaps. Card tracks use a shorter 48-percent proportion, capped at 180 px, and a six-pixel thickness. Addresses move to hover hints and keyboard-accessible details. With collection disabled, columns return to name, address, tags and recent connection. Failed cards omit recent connection time. Host action menus use the normal text-only treatment without a details entry. Forwarding is a child of host management and shares its horizontal insets. Breadcrumb ancestors and current destinations use one font size; only the current destination gains weight.

## Elevation & Depth

Static content is separated primarily by surface tone. Floating menus and dialogs use the shared floating treatment. Do not add ornamental top rules, individual list-row borders or unrelated shadows to convey hierarchy.

Drag insertion placeholders use the existing rounded hover fill without an edge border. Navigation actions and shared list rows keep their measured slot geometry; connected document tabs retain their transparent gap.

## Shapes

`theme.css` owns three global corner tiers: large 14 px, medium 10 px and small 10 px, matching the user's explicit values. Large settings groups, history groups, full usage sections, dialogs and application-painted window content use `--radius-lg` through `--radius-block`. Composers, host cards, compact usage cards, notifications, errors and floating menus use `--radius-md` through `--radius-card`. Sent messages, tool cards and shared fields use `--radius-sm` through `--radius-inner`. Small and medium remain independent even while their values match. The native compositor owns the outer frame on Windows; its content must not add another corner mask that separates the native border from its edge. Maximized and fullscreen windows stay flush. Segmented thumbs derive their corners from the track minus its inset. Circular status marks and switches retain their functional shapes; connected edges and full-bleed rows retain their zero-radius joins. Favorites and tag filters are compact capsules; primary split buttons are one continuous shape with a single internal separator. Favorite marks in the editor header have no background.

## Components

File read and write failures use one timed notification, with no duplicate error or reload placeholder in the editor body. The existing toolbar owns reloading. Ordinary file-error cards close after eight seconds of reading time, pausing for hover, keyboard focus, expanded details and hidden pages; persistent failures remain explicitly dismissible.

Remote profiles without shell integration use classic terminal rendering regardless of the saved block preference. Password controls appear only for a detected secret prompt and return to live input when it disappears. A missing snapshot never blanks the live surface. Waiting for integration does not add another terminal mode or prove authentication.

The canonical theme palette in `src/config/theme/tokens.ts` maps through `paletteToCssVars` into `src/app/theme.css` aliases and shared controls. Light appearance separates cool-gray toolbars (`surface`), a near-white canvas, white terminal content, gray cards, white fields, and a distinct auxiliary panel. Decorative group colors, chart series and tag dots keep vivid light-mode hues from a dedicated palette. Text and syntax retain the darker contrast palette. Model capabilities use accessible 16 px icons in small tinted pills: green vision, violet reasoning, orange tools and blue search. Success notifications use a single check mark. Shell profiles share one entry in the Terminal section, with a standard terminal icon. The compact switcher above the settings groups uses the same button treatment as the model provider switcher. It shows the shell name and colored mark, and opens an anchored list. Opening mode appears in settings and menus when the profile has a choice.

Text-entry fields in settings, new SSH connections and quick connect use a one-pixel neutral outline with a slight increase in focus contrast. Composite text fields draw the outline around the whole control. Search fields and select triggers use borderless surfaces. The light command composer keeps a visible one-pixel edge on the white canvas. Active connected tabs inherit their content surface. Deep Black uses the ordinary neutral selection surface and white action text and switch thumbs.

Memory settings has one compact two-row card: aggregate status and a text reload action, followed by assistant review. Counts stay inline with their labels, without large statistic tiles or icons. It never lists or edits memory bodies. Loading and failures reuse the shared status and persistent notification components. Assistant review opens its own briefly named conversation through the usual authorization path.

Skills uses a page header with catalog and import actions, a count and search row, and one quiet list with identity, description, enable switch and detail chevron. Rows have no permanent button fill. A detail replaces the page title with its breadcrumb, then shows identity, actions, availability, trust and real metadata. Instructions and files open explicitly; unavailable author/version metadata is never invented. Search and list state survive returning from details. Model context and response controls use compact paired rows in the model dialog, followed by capability declarations. Each font group contains its own controls and preview, with no separate preview section or stacked outer padding.

The common start page groups terminal profiles and saved hosts, native and external conversations, and file creation and opening as distinct tasks. It reuses the launcher grid and typography rather than promoting the default terminal as the only creation path. Mixed history rows show a shared split icon, pane count and member types; expansion reveals members without loading their transcripts. Terminal panes are individually placed existing hosts, not nested terminal workspaces.

Use `SidebarItem`, `TextInput`, `SegmentedControl`, `TagInput`, `Select`, `CheckboxMenu`, `ContextMenu`, `ErrorBox`, `ConfirmDialog`, `Toggle` and the existing button family. Connection authentication has four explicit parallel modes; settings option groups use authored selects. Opacity uses `RangeInput`, a thin blue track with native range keyboard semantics.

Action-menu labels share a left-aligned inset without an empty icon column. Selection checks sit at the far right, alongside the shared trailing shortcut and submenu affordances. Explicit multi-select checkbox controls retain their checkbox semantics.

Resource-switching menus use the shared 320 px bounded variant, with single-line ellipsis and full accessible names and themed hover hints. Group headers retain their original color-chip sizing and selection, hover, folding and drag behavior without an added outer tab background. Empty groups disappear when their last tab leaves. File-only groups do not offer session archival; files and comparisons remain in live workspace restoration, outside session history.

External conversations keep only the agent's permission choice and searchable model picker in the composer footer, matching native conversations. Other session choices, execution targets and context usage belong to the persistent sliders panel in the shared tab toolbar or sidebar heading. Choices reuse shared fields; permission changes remain owned by the external agent. The default execution target is discussion only. Both sidebar backends share a conversation title and the same history, settings and new actions. Agent selection lives in settings. Tool questions use vertically spaced full-width choices inside the owning transcript; integration adds no separate toolbar or notification stream. Streaming keeps the composer available and shows cancellable queued inputs above it.

Sending shows the existing pulsing cursor and working label immediately, including before the first external reply. The placeholder is presentation-only and is not stored as a message. Reading pauses automatic scrolling immediately, while the return-to-latest control appears only after a 64 px gap. Reaching within 12 px of the bottom hides it immediately and resumes following. Small wheel movement and nested scrollers do not introduce a jump control at the current position.

Tab-toolbar menus sit four pixels below their trigger. Creation uses at most two menu levels; terminal, server and agent choices close both levels before opening the existing rich launcher, retaining the toolbar anchor rather than the disappearing menu row. Agent search, availability and project directory remain part of that shared launcher.

The global strip owns tabs, creation and history. Each split pane has a compact heading with its own resource tools. A single unsplit resource keeps the existing toolbar arrangement. Opening an independent conversation sidebar preserves each pane's controls and draft.

Each conversation pane includes side docking for its own native or external conversation. A dock that cannot fit keeps the original main placement and draft. Sent attachment cards follow the user question; their previews dismiss on outside press or Escape, restoring chip focus on Escape. Image-capable models receive images in pure chat as well as agent mode. Expanded find/replace keeps its close control in the upper find row.

Independent conversations may generate simultaneously in main panes and the sidebar. Each composer shows only its own busy, queue and stop state. Transient model connection failures keep the existing pending reply while bounded retries run; exhaustion retains the shared inline reply error and manual retry.

Enabled controls have deliberate gray hover, visible focus, disabled and busy states. Shared segmented controls animate selection and brighten foreground on hover without changing the fill. Errors preserve readable text and expose technical details separately; retry and dismiss controls never shrink into diagnostic text. Host cards and status cells distinguish stale read failure, authentication failure and offline state inline. The editor remains a single-file text editing surface with common editing commands, explicit file destinations and guarded unsaved changes. Filename, encoding and cursor information share the bottom status line; floating search never pushes the document. Markdown preview and optional modal keybindings preserve the mounted editor buffer.

All icons come from shared icon components. Do not substitute text symbols or native disclosure triangles. Animation uses the existing 140–260 ms motion scale and respects reduced motion. Existing terminal scrollbar exceptions retain their shared owner.

Persistent errors and transient messages use the same notification card, including typography, padding, semantic icon and centered dismissal. Transcript failures fill the reply column and use a neutral card with a status icon and retry in the heading. The disclosure and diagnostic panel follow equal side insets. The details label and arrow brighten on hover. Copy sits inside the expanded log next to its scrollable text. The editor find strip has four equal corners and a vertically centered close control. Editor typeface, size, weight and line spacing are independent of terminal and conversation metrics, and live on the shared font and display page. The editor preferences page owns modal keybindings, wrapping and optional line numbers. Local and remote opening pages contain only target-specific destinations.

Agent selection in conversation settings uses the shared dropdown field trigger and existing rich launcher. Refused tool results share the failed badge treatment; cancellation reuses the approval badge palette. Answered questions retain only the selected option or typed answer as inset plain text; no highlighted or inactive options remain. Tool cards never add footer error messages or automatic failure notifications. Explicit result review uses the bottom-right error surface. Routine repository failures use the shared bottom-right informational notification with timed dismissal, details and recovery. Resource monitoring, forwarding and disconnected-session status remain beside their resource; reply failures remain in the transcript.

## Do's and Don'ts

The About page keeps the settings rhythm: a product mark and short description, the standard settings group for version and stable updates, then ordinary shared resource buttons. Update progress survives navigation; installation requires confirmation and preserves the existing unsaved-document decision. Notifications keep their shared card and extend reading time by severity and text length, pausing while hovered, focused or in the background. A notification with diagnostics has an expansion control beside dismiss. Expanded details align with the heading text on the single card surface, with copy at the right and recovery actions below.

Inline rename inputs use the shared field with a fixed 176 px target constrained by available width and an eight-pixel action gap; typing never shifts adjacent controls. Tab-card fields fit their 24 px content row. Sidebar conversation actions stay pinned to the right edge. Selected model names do not gain weight. Editor status stays one 32 px line at all widths, omitting secondary metadata before it can wrap. The filename has no trailing decoration; unsaved drafts have a separate text label. A live modal command has a centered 28 px input in that same row and returns to ordinary metadata when dismissed. Conversation recovery stays in the existing sidebar settings menu, using the shared select.

- Reuse the closest existing workflow and verify narrow and wide layouts in both themes.
- Preserve terminal, document and conversation state when changing presentation or position.
- Keep full values available through accessible labels, details or editing without forcing rows to wrap.
- Do not invent a second primary blue, a second input treatment or character icons.
- Do not turn the text editor into a project-oriented environment.
