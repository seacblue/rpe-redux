# Keyboard

RPE Redux keeps the placement loop under the left hand. Q/W/E/R place notes and events, movement commands use the left half or the thumb, and the arrow keys remain familiar alternatives. Every binding is editable in **Settings → Shortcuts**. The declarations live beside their actions in `src/core/edit/shortcuts/` and the implementing modules; the shell dispatcher is `src/frontend/platform/shortcuts/editorKeyboard.ts`.

## Placement and editing

| Action                                  | Default                        |
| --------------------------------------- | ------------------------------ |
| Place Tap / anchor event                | `Q`                            |
| Place Drag                              | `W`                            |
| Place Flick                             | `E`                            |
| Place Hold / place event                | `R`                            |
| Cancel placement / clear selection      | `Esc`                          |
| Delete selected objects / curve segment | `D`                            |
| Undo                                    | `Ctrl+Z`                       |
| Redo                                    | `Ctrl+Shift+Z` / `Ctrl+Y`      |
| Copy / cut / paste                      | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` |
| Copy all event layers in the span       | `Ctrl+Shift+C`                 |
| Paste keeping time                      | `Ctrl+Shift+V`                 |
| Jump to clipboard start / end           | Unbound (set in Settings)      |
| Clear clipboard                         | `Ctrl+Shift+Delete`            |
| Select all                              | `Ctrl+A`                       |
| Save chart                              | `Ctrl+S`                       |
| Toggle horizontal grid                  | Unbound (set in Settings)      |
| Toggle vertical grid                    | Unbound (set in Settings)      |

`R` places a Hold over the note area and an event over the event area. A second click finishes the placement; an endpoint before the start swaps the two anchors. For keyboard event placement, the key that finishes the two-key gesture controls hooking: Q synchronizes the event's two values, while R leaves them independent. `Esc` cancels a started but unfinished placement, and clears the selection when nothing is pending. `D` deletes the selected curve segment while the curve stage is open and selected objects otherwise. Clipboard start and end jumps have no default key; assign them in **Settings → Shortcuts** when needed. Chart selections are written as RPE-compatible JSON objects to the operating system's text clipboard: notes use `notes`, events use `events`, and a mixed selection includes both. Each object carries its RPE line and event-layer metadata. On paste, Redux applies the current target line and layer once rather than calculating source line/layer differences; a single event layer is the reliable cross-editor case, while multi-layer metadata remains available to RPE and other editors that interpret it. The editor silently reads an existing chart selection when it starts, then reports later external clipboard changes. When the clipboard ghost preview is enabled, the current note and event skins show the clipboard at the pointer's snapped paste target with translucent alpha. Multi-line editing previews every target track on its own panel and pastes only the tracks that field shows, so the ghost never promises a track the paste would drop.

The **Quick curve generation** shortcut is unbound by default and can be assigned in **Settings → Shortcuts**. Move the pointer over a note and press the configured key to open the curve-note inspector with that note as the start, then move over another note and press the key again to set the end. The floating quick panel appears after both notes are picked; drag its title row to move it, change the type and easing, and generate the intermediate notes. A reversed pick order is swapped to the earlier beat when generating, and a further shortcut press starts a new curve. The quick panel's Hold type writes one hold per point, each lasting one beat division (`1/X` at the current horizontal line count). Cancel the quick panel to drop both anchors and keep editing the pane by hand.

## Pointer selection

| Action                                              | Default                     |
| --------------------------------------------------- | --------------------------- |
| Select note, event, or judge line under the pointer | `Mouse Left`                |
| Sweep-select timeline objects                       | `Mouse Left` drag           |
| Sweep-deselect timeline objects                     | `Mouse Right` drag          |
| Add or remove one object from the selection         | `Ctrl+Mouse Left`           |
| Marquee-select objects                              | `Shift+Mouse Left` drag     |
| Marquee-deselect objects                            | `Alt+Shift+Mouse Left` drag |

These pointer meanings are registered in **Settings → Shortcuts**. A plain left press selects the object beneath the pointer or current cursor; Ctrl toggles one object; Shift starts a box selection; and the two sweep bindings apply the path under the pointer. Middle-click has no selection meaning.

## Event layers and relative paste

| Action                        | Default                                   |
| ----------------------------- | ----------------------------------------- |
| Event layers 0 / 1 / 2 / 3    | `Ctrl+Q` / `Ctrl+W` / `Ctrl+E` / `Ctrl+R` |
| Extended event layer          | `Ctrl+T` (event area)                     |
| Copy all event layers in span | `Ctrl+Shift+C`                            |

`Ctrl+Shift+C` copies every base layer of the selected event types whose start falls inside the selection's time span. Paste is relative: the earliest copied object becomes the time anchor, line offsets are kept from the lowest selected line, and layer offsets are kept from the lowest copied layer. Pasting on layer 1 a block copied from layers 0-2 therefore lands on layers 1-3. A layer that would pass layer 3 is dropped silently rather than being written into the extended layer. `Ctrl+T` selects the extended layer only while the event area owns the pointer; elsewhere it still opens the note-skin settings page.

## Sampling

| Action                              | Default         |
| ----------------------------------- | --------------- |
| Sample selected event start / end   | `V` / `Shift+V` |
| Sample the event field being edited | `Alt+V`         |
| Apply the sample / cancel sampling  | `F` / `Esc`     |

`V` opens the workspace sampler for the selected event; the sampler then reads the pointer in the preview. `Alt+V` starts from the exact field that has focus, so editing an end anchor does not require leaving the keyboard. `F` applies a locked sample, and `Enter` does the same while the preview has focus. Sampling works on one selected event at a time. The guide-hide and apply keys are ordinary rebindable shortcuts under **Sampling**; `Esc` stays the fixed cancel key.

## Movement and multi-line

| Action | Default |
| --- | --- |
| Previous / next line | `Z` / `X` (or `←` / `→`) |
| Jump to a judge line | Hold `Ctrl`, type a 0-based line number, release `Ctrl` |
| Nudge selection left / right | `Z` / `X` (or `←` / `→`) |
| Nudge selection earlier / later | `↓` / `↑` |
| Stick events to the next / previous event | `G` / `B` |
| Toggle hook state for selected events | `F` |
| Open multi-line editing | `J` |
| Switch multi-line notes / events | `K` |

`Z`/`X` step between lines when nothing is selected and nudge the selection when something is selected. Multi-line shortcuts apply while the editor workspace has an open document.

`G` and `B` stick the selected events' values to their neighbour on the same track: `G` writes the next event's start value into the selected event's end, and `B` writes the previous event's end value into its start. `G` is RPE's stick key, and the event inspector's stick button runs the same forward command. An event without a neighbour in that direction is skipped, and so is a shader event, whose two values are shader parameters. A hooked event keeps both values equal, and sticking a run of selected events chains through the value the previous event just took. Moving a selection in time is the arrow pair.

`F` toggles the hook state of all selected events in one edit. The last event added to the selection decides the target state: if it is unhooked, all selected events become hooked; if it is hooked, all selected events become unhooked. For a box selection, left-to-right uses the rightmost hit and right-to-left uses the leftmost hit. While the sampler is open, `F` keeps its sampling-apply meaning.

Hold `Z` while dragging an event bar to trim its **head** with the primary button or its **tail** with the secondary button. On a Hold, the primary button follows the pressed zone: its **head** trims the start time, its **body** moves the whole Hold, and its **tail** trims the end time; the secondary button trims the tail from any Hold zone. Thin caps keep a minimum drag grip, including the padded hit area just outside the painted span. With exactly one event selected, the press may start anywhere in that field, including empty space: a click moves its head (primary) or tail (secondary) to the pointer row, and a drag follows it live. With exactly one Hold selected, a primary or secondary press may start outside every Hold to move the selected head or tail to the pointer row; a press on the Hold keeps its head, body, or tail zone. Otherwise, start on the object itself to select it and drag its edge or body. A plain press near an event bar's top or bottom edge trims that edge; Ctrl+left remains the selection-toggle gesture, and Ctrl+right on a Hold trims its tail. The moved edge follows the pointer row with the usual time snapping, the inspector's start and end fields and the timeline's head and tail value labels follow the preview, and a right-button drag release opens no menu or editor page. Plain `Z` line stepping/nudging runs when a short `Z` tap is released; starting a pointer gesture or holding `Z` long enough to auto-repeat cancels that pending movement, so preparing a drag never moves the selected Hold. If another shortcut is bound to `Z`, use the arrow-key alternatives or rebind it in **Settings → Shortcuts** before using the drag prekey.

Ctrl+wheel steps the active line. While multi-line editing is active the selected line set stays and only the active line moves, so the line field's `0-15 (3)` annotation follows the wheel. The step stays inside that set and follows ascending line numbers, not the order the expression was written in; from the first or last line of the set it wraps to the other end. The written order is untouched, so the expression never sorts itself. The field itself reads `0,15`, `0，15`, and `0 15` alike, and accepts `0-15`, `0:15`, and `0：15` ranges next to a trailing `(active)` annotation. An optional step writes `80:119/5` with an inclusive end, and a line folder's name adds every line it holds. Folder names drop commas and parentheses when created or renamed; names reserved by the expression grammar receive the first available numeric suffix, so a folder can always be written here. The written order is preserved: adding a line appends it, removing a line or block splices the affected range where it stands, and the field never merges or sorts the tokens.

While multi-line editing shows more than one panel, dragging empty timeline space with the primary button pans the panels horizontally instead of starting a sweep. Both sweep gestures are unavailable in that layout, so neither the primary-button sweep-select nor the right-button sweep-deselect starts a sweep, and a `Shift`+drag marquee takes over additive and subtractive selection; a primary click that does not drag clears the selection. A marquee selects over the whole beat range it is dragged across, including events past the visible window. Single-panel layouts keep both sweeps.

Hold `Ctrl`, type a judge-line number, and release `Ctrl` to jump to that line and switch the timeline to a single-line selection. Line numbers are 0-based. An existing `Ctrl+number` command takes precedence over the gesture; an unavailable line number leaves the current line unchanged and shows a warning. Shortcut recordings preserve the physical digit block as `DIGIT0`…`DIGIT9` or `NUMPAD0`…`NUMPAD9`; the legacy written form `1` remains an alias for `DIGIT1`.

The stage drag handles remain; the same transforms are also available from the keyboard:

| Action | Default |
| --- | --- |
| Scale selected notes narrower / wider | `Alt+Z` / `Alt+X` (or `Alt+←` / `Alt+→`) |
| Move selection to previous / next line | `Alt+Shift+Z` / `Alt+Shift+X` (or `Alt+↑` / `Alt+↓`) |
| Event start earlier / later | `Alt+B` / `Alt+T` (or `[` / `]`) |
| Event end earlier / later | `Alt+Shift+B` / `Alt+Shift+T` (or `Shift+[` / `Shift+]`) |

The left-hand chords are the defaults; the arrow and bracket chords remain familiar alternatives for a keyboard-only pass. Dragging a control ball uses the same transforms; while a note-scale drag is active, hold `1` or `2` to anchor the left or right edge, and press `Esc` to cancel the drag. Those keys belong to the live gesture rather than the shortcut table.

## View and transport

| Action                         | Default                                         |
| ------------------------------ | ----------------------------------------------- |
| Preview only / previous layout | `Ctrl+Space`                                    |
| Note region                    | `Ctrl+Shift+Q`                                  |
| Event region                   | `Ctrl+Shift+W`                                  |
| Preview region                 | `Ctrl+Shift+E`                                  |
| Notes and events together      | `Ctrl+Shift+R`                                  |
| Reset the view                 | `Ctrl+Shift+F`                                  |
| In-game UI                     | `Ctrl+Shift+G`                                  |
| Play / pause                   | `Space`                                         |
| Hold preview playback, return  | `T`                                             |
| Hold preview playback, stay    | `U`                                             |
| Timeline backward / forward    | `Wheel Down` / `Wheel Up`                       |
| Fast seek backward / forward   | `Alt+Wheel Down` / `Alt+Wheel Up`               |
| Next / previous judge line     | `Ctrl+Wheel Down` / `Ctrl+Wheel Up`             |
| Multi-line scroll              | `Ctrl+Shift+Wheel Up` / `Ctrl+Shift+Wheel Down` |
| Zoom timeline out / in         | `Alt+Shift+Wheel Down` / `Alt+Shift+Wheel Up`   |
| Settings                       | `Ctrl+K`                                        |

`Ctrl+Space` uses a runtime-only preview overlay: from a normal layout it shows only the preview without rewriting the note, event, or preview switches, and the next press restores those switches. If the raw layout is already preview-only or empty, it restores the latest complete recorded snapshot instead. Note, event, and preview changes made within 500ms are committed as one snapshot, so intermediate combinations are not used as the return target. The preview and empty layouts are valid snapshots. Choosing the note or event region directly leaves the preview overlay and keeps the selected layout.

Audio volume is controlled from the expandable console at the bottom-right of the sidebar. `Alt+Shift+Wheel` remains reserved for timeline zoom when the pointer is over the timeline. Plain `Shift+Wheel` has no default timeline action, so it remains available for range selection gestures.

In multi-line editing, `Ctrl+Shift+Wheel Up` and `Ctrl+Shift+Wheel Down` scroll the active note or event panels left and right. The offset is clamped to the available panel range, and both directions can be rebound in **Settings → Shortcuts**.

`T` and `U` are held audition gestures. While held they switch to the preview-only layout and play; releasing restores the layout. `T` also returns to the time where the hold began, while `U` stops at the release position. The toolbar's preview-audition button uses the `T` behavior. When the chart is already playing, the hold only hides the authoring surfaces: releasing restores them and the playback keeps running, so a running chart is never paused or rewound by these keys.

`Space` is the plain transport toggle and never changes the layout. The toolbar's play button also owns RPE's playback layout: starting hides the note and event regions behind the preview, and pausing shows them again at the current position.

Play/pause and undo/redo use workspace scope because they belong to the open document rather than the timeline. `Space`, `Ctrl+Z`, and `Ctrl+Shift+Z` / `Ctrl+Y` therefore work on the global and design pages while a chart is open. Text fields keep their native editing keys.

## File and application keys

| Action                                                  | Default        |
| ------------------------------------------------------- | -------------- |
| New chart                                               | `Ctrl+N`       |
| Open chart                                              | `Ctrl+O`       |
| Save chart                                              | `Ctrl+S`       |
| Settings                                                | `Ctrl+K`       |
| Settings fallback                                       | `Esc`          |
| Show Project document list                              | `Ctrl+Shift+H` |
| Previous / next chart on the Project document list page | `Q` / `E`      |

New chart, open, and settings work on the Project document list page before a chart is open. Save requires an open document. The show-project-list action requires an open document and is enabled away from the Project document list page. `Q` and `E` move the selection through the visible Project rows, including the current search result. `Esc` opens Settings only when the Project list or editor has nothing else to cancel; a dialog, menu, control popup, onboarding step, text field, or active gesture keeps the key.

## Developer mode

When the desktop host enables developer mode, or after the About logo is activated ten times, the developer settings page and its actions become available. No host opens the section on its own — a debug build and the browser development loop start closed too — so the gesture is the only way in outside a host that reports developer mode. Developer commands stay out of the application menu:

| Action              | Default |
| ------------------- | ------- |
| Toggle DevTools     | `F12`   |
| Performance monitor | `F3`    |
| Developer findings  | `F4`    |

These keys follow the same gate: in a release host they answer nothing until the About gesture opens the developer section, and they stop answering again when the gesture closes it. The monitor and the findings panel are developer surfaces end to end — their switches refuse to move and their panels stay hidden while the section is closed, so neither the keys nor the settings checkboxes can store an "on" preference behind a closed section.

## Mouse keys and held-key chords

Mouse buttons and wheel directions are ordinary key tokens: `MOUSE0` left, `MOUSE1` middle, `MOUSE2` right, `MOUSE3` back, `MOUSE4` forward, and `WHEELUP` / `WHEELDOWN` / `WHEELLEFT` / `WHEELRIGHT`. The shortcut chips draw them as fixed inline PNGs; a theme cannot replace or recolour them.

A binding can hold several non-modifier keys together. Write them with `+`, in any order: `E+MOUSE2` means "hold `E` and right-click", and `CTRL+E+MOUSE2` adds Ctrl. While recording, hold the first key and then press the completing key, or release the mouse button while the keyboard key is still held. A binding matches when its trigger key is pressed and every other listed key is held; the longer chord wins when both it and a shorter binding could run. Modifiers are an exact set, so `ALT+MOUSE0` does not match `ALT+SHIFT+MOUSE0`; extra held keys never disable an ordinary binding, so a plain `MOUSE2` action keeps working while a modifier-like letter is held. One binding may name at most four non-modifier keys.

## Conflict reporting

Two bindings are a conflict when they resolve to the same modifiers and held keys and their scopes can be available at the same moment. `MOD` resolves to the platform's primary modifier before comparison, so `MOD+S` and `Ctrl+S` collide on Windows. A key that is shared by commands in disjoint scopes — editor versus modal, or editor versus a drawn surface — is not reported. Parent and child scopes (`app` and `editor`) do overlap and remain a conflict.

A conflicting chip in **Settings → Shortcuts** takes the urgent border colour and a red inset ring, and its tooltip names the other commands. Conflict detection is per binding: a command with two alternate keys marks only the one that collides.

## Scope rules

Bindings are registered in one of these scopes: `emergency`, `modal`, `surface`, `editor`, `workspace`, `app`, or `instrument`. Capture and urgent dialogs own the keyboard; editor shortcuts take first refusal while the edit workspace is active, and the most specific available scope wins when two commands share a binding. Text entry and open menus keep their native keys.

Scope availability decides whether two commands can collide. `emergency` is always available; `instrument` survives ordinary dialogs; `app`, `workspace`, `editor`, and `surface` require no modal; `workspace` and `editor` also require an open document away from the home screen and text entry, while `surface` requires a drawing surface. `editor` and `surface` are disjoint because a drawn surface excludes the editor's own key table, and `modal` is disjoint from all four modal-free scopes.

`Esc` is a fixed system cancel key rather than a registered shortcut: the surface that owns the current gesture consumes it, and it never appears in the shortcut editor. When no surface owns it, the Project document store and editor open Settings.
