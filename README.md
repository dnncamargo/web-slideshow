# web-slideshow

web-slideshow is a cloud-first slide authoring and presentation system built around a strict canonical document model, shared rendering, immutable publication snapshots, and live presentation control.

The same canonical Presentation moves through the complete lifecycle:

```text
Library / Editor
→ save / reload
→ publish
→ immutable version
→ Control
→ Player
→ Watch
```

## Product surfaces

```text
web-slideshow
│
├── Public Portal        /
│
├── Studio               authenticated namespace
│   ├── Library          /studio/library
│   ├── Editor           /studio/editor
│   └── Control          /studio/control
│       └── Maintenance  /studio/control/maintenance
│
└── Live Runtime         public
    ├── Player
    ├── Watch            /watch
    ├── Demo             /demo   (technical route)
    └── Cover            /cover  (technical route)
```

- **Public Portal** — public application root. Without a publication context it remains neutral and exposes the self-contained demo. With `?publication=<publicationId>`, it resolves that public publication's owner-scoped Live and exposes Cover/Watch only while that same publication is active.
- **Library** — authenticated presentation management, folders, import/export, publishing, lifecycle actions and Custom Library access.
- **Editor** — visual authoring of the canonical Presentation, with session-scoped History and Undo/Redo.
- **Control** — authenticated live-session control, navigation, Player options, contextual element controls and Player-state feedback.
- **Maintenance & Diagnostics** — a Control-owned authenticated operational surface for Player evidence, bounded recovery, remote diagnostics mode and explicit Player disconnection.
- **Player** — projection runtime with persistent technical identity. First-time setup pairs the Player to one authenticated account through a temporary PIN; subsequent boots reuse that durable account binding until the owning account explicitly disconnects it in Maintenance, after which the same Player identity returns to PIN pairing.
- **Watch** — public read-only audience surface at `/watch?publication=<publicationId>`, following actual Player-applied state only while that requested publication remains Live.

The public root is deliberately not another Player and never chooses an arbitrary account Live. Publication-scoped Cover (`/cover?publication=<publicationId>`) remains static/read-only while publication-scoped Watch follows the real Player state.

## Repository structure

web-slideshow is a pnpm monorepo.

```text
apps/
  studio/         Public Portal + authenticated Library, Editor and Control
  player/         Player, Watch, Demo and Cover runtimes
  player-legacy/  separated compatibility runtime

packages/
  document-schema/  canonical Presentation contract and validation
  math-source/      restricted mathematical intent for Plot
  renderer/         shared semantic rendering pipeline
  theme/            shared presentation defaults
  ui/               shared UI tokens and primitives
  firebase/         shared Firebase support
```

The canonical document contract lives in `packages/document-schema`. Studio previews and runtime surfaces reuse the shared renderer rather than maintaining separate presentation contracts.

## Canonical document principles

The application stores a semantic Presentation instead of serialized Editor DOM/application state.

Current invariants:

- `schemaVersion` is literally `1`;
- schemas are strict and responsibility-specific;
- one canonical representation is preferred for each authored intention;
- published versions are self-contained immutable snapshots;
- Studio-private metadata and transient UI state do not enter the canonical Presentation;
- Player never depends on private Custom Library records;
- `textbox` is not canonical — boxed text is `Container + Text`;
- hierarchy is the nested document tree, not `parentId` or numeric `zIndex`;
- Flow is the absence of absolute positioning; authored edges require `layout.position: "absolute"`;
- canonical changes are driven by concrete product requirements, not speculative compatibility layers.

New duplicate Slide/object IDs are normalized from a stable pre-copy family root instead of extending nested `copy` suffixes. Existing persisted IDs are not automatically rewritten; cleaning up already stored Slide and object IDs such as `copy-copy-copy` remains a separate task and must preserve every reference to those IDs.

The current element union includes:

```text
text
image
gallery
code
terminal
table
plot
shape
interactive
divider
embed
blocks
scripted
topics
container
```

## Authoring and Presentation-local reuse

The application distinguishes private reusable masters from Presentation-local live relationships.

```text
Custom Library resource
→ copy/materialize values into Presentation
→ Presentation owns the resulting canonical data
```

## Managed assets and Presentation Resources

Firebase remains responsible for Auth, Firestore and Realtime Database state. Managed binary files use Vercel Blob. Custom Library resources are private reusable masters/sources; applying one materializes the required canonical data into the Presentation, including public resource URLs needed by runtime when applicable.

The ownership boundary is:

```text
private Custom Library resource
→ materialize/copy into Presentation
→ published/exported Presentation carries its canonical runtime data/resources
```

Player and published presentation runtime do not depend on private Custom Library records. A managed asset store supplies bytes where required; it does not create a private runtime dependency or a generic persisted `FileResource` model.

### Unified Storage behavior

Storage is the unified physical file manager shared by Files and Fonts. Uploaded Files provides owner-scoped Vercel Blob inventory, upload, search, classification, sorting, file details and safe previews, persistent protection, and individual physical deletion. Physical existence is authoritative in Vercel Blob. Firestore stores owner-scoped annotations, durable upload intents, logical File/Font associations and deletion state; it is not a parallel physical inventory.

New uploads use the physical pathname `users/{uid}/assets/{assetId}.{extension}` with a UUID asset ID and an explicit canonical MIME type from the shared extension classification. Upload intent reconciliation is durable and conservative: an expired lease does not prove a transfer ended, provider uncertainty does not authorize an unsafe retransmission, and completion requires authoritative physical metadata verification.

Individual deletion is authenticated and owner-scoped, respects persistent protection, and retains one durable deletion operation across retries. Matching logical associations are removed only after Vercel Blob absence is verified. Firestore and Vercel Blob do not share a transaction, so the workflow does not claim cross-provider atomicity; retries reconcile ambiguous provider responses.

Logical Storage rename is alias-only: it changes the owner-facing `displayName` used in the Library/Storage interface while preserving the `assetId`, physical pathname, Blob URL, MIME type and bytes. Presentations identify managed resources by stable resource identity, not by this display alias. Renaming a file in Storage therefore does not rewrite or otherwise alter a Presentation or an immutable published version.

Fonts and Uploaded Files are two views of the same managed assets, but their deletion entry points are currently split. Deleting a managed family in Fonts removes its family registration without physically deleting its managed Blobs. Deleting a managed asset in Uploaded Files removes the physical object and its matching logical associations after Blob absence is verified. A user may therefore need to perform two separate deletions. The target is one coordinated deletion initiated from either view, with shared-reference checks and durable deletion history; this unified behavior is not yet implemented.

Legacy extensionless Blobs remain visible and may have correct physical `Content-Type` metadata even when the Vercel Dashboard displays “unknown.” No automatic migration is required or implemented. The current Firebase and Vercel resources are the designated development/test environment. The development Blob Store is attached across Vercel environments, so the configured Store identity remains significant.

Presentation Resources have two independent dimensions:

| Semantic kind | Examples |
|---|---|
| Text | `.txt` |
| Markdown | `.md` |
| Structured Data | `.csv`, `.json`, `.xml` |
| Image | `.png`, `.jpg`/`.jpeg`, `.webp`, `.gif`, `.svg` |
| Audio | `.mp3`, `.wav`, `.ogg` |
| Font | `.ttf`, `.woff`, `.woff2`, `.otf` |

Representation is separate from semantic kind: `text` or `binary`. For example, Markdown is a Markdown document represented as text; JSON is Structured Data represented as text; SVG is an Image represented as text; PNG is an Image represented as binary; MP3 is Audio represented as binary; and TTF is Font represented as binary. Markdown expresses document structure and semantics; it does not inherently define visual appearance.

The product should be driven primarily by semantic resource kind. File extension is import/validation evidence rather than canonical resource identity. MIME type and extension may participate in import detection, validation, upload constraints and media handling.

This taxonomy is a product/architecture direction only. It does not introduce a new persisted schema, freeze implementation field names, or change `schemaVersion`, which remains literally `1`.

## Structured source editing

Studio has one shared CodeMirror-based editing surface for textual authoring, while each consumer retains its own persistence boundary.

Current consumers are:

- Presentation text Files: `.txt`, `.md`, `.csv`, `.json`, `.xml` and textual `.svg`; Save commits `file.source.content`.
- Scripted: HTML, CSS and JavaScript use local Inspector drafts; editor Save updates only the corresponding draft and **Apply / Run** remains the canonical aggregate commit.
- Shape Custom path/SVG: editor Save updates only the existing `pathSource` draft; raw path data uses the plain-text profile, bounded SVG uses the XML profile, and the existing Shape **Apply** path remains the only canonical materialization boundary. Shape does not persist the original SVG source.

The shared surface provides syntax-aware CodeMirror profiles where applicable, pairing/indentation helpers, local Undo/Redo, Format Code for supported structured/code profiles, line numbers, active-line highlighting, selection-match highlighting and compact Find/Replace backed by `@codemirror/search`. Search and Replace mutate only the transient editor draft until the owning consumer's existing Save/Apply boundary is invoked.

This is intentionally a shared authoring surface, not a generic persisted source-document abstraction. No additional editor consumers are planned by this workstream.

Editor History is a current authoring capability. It provides session-only Undo/Redo over canonical Presentation snapshots; History is not persisted into the document or carried into a new Editor session.

Presentation-local systems include Palette references, FontResources, Text Styles and Linked Styles.

Text property precedence:

```text
1. authored local Text property
2. Text Style property
3. Theme role baseline / default
```

Inspector edits are local to the selected Text and keep its relationship attached. Resources edits modify the shared Text Style; adding, editing or removing property `P` clears local `P` from all currently linked Texts while leaving unrelated property `Q` untouched. Text content and rich content are not Style-owned.

A detached Text materializes its effective typography locally and no longer counts as linked usage even when it retains a fundamental `variant` role.

## Text effects

Text Fill is one logical property and persists as either `style.color` or `style.gradient`. A Gradient is composed once across the Text content; rich-text `marks.color` remains an explicit solid override. Shadow is glyph-based. Glow is a Text-local external glyph halo, so Shadow and Glow can coexist while neither effect is owned by Text Style. Text Style owns the logical Fill, and the shared renderer keeps Studio and Player output in parity through publication. The canonical `schemaVersion` remains literally `1`.

Linked Style property precedence:

```text
1. authored local property on the linked element
2. compatible Linked Style property
3. element / Theme / role default
```

Linked Styles are Presentation-scoped, self-contained and target-specific. The supported targets are Container, Topics, Code, Terminal, Table (with separate `simple` and `structured` contracts) and Divider; this is not generic support for every element type. Container remains targetless in persisted representation, while the other targets persist their target and Table also persists its mode. Inspector edits remain local to the selected element. Resources edits modify the shared Style, and adding, editing or removing property `P` clears local `P` from all currently linked applicable usages while leaving unrelated `Q` untouched. Removing a definition property does not materialize the old linked value; only Detach materializes the effective linked values locally.

Target contracts are intentionally different: Code owns layout, visual surface, body typography and effects; Terminal additionally owns semantic terminal colors and title typography; Simple Table owns simple-table appearance, limited typography and effects; Structured Table owns structured appearance such as header, alternate rows and divider opacity, without a top-level typography contract; Divider owns position/size, background/radius and opacity. Runtime CSS hooks such as `className` remain local, as do Code content/config, Terminal title/lines/titleStyle, Table content/config/mode and Divider orientation.

Resources creates a Linked Style by selecting the element type first, entering a name and choosing a compatible first property; Add to Linked Styles infers the selected element type and does not expose an editable type selector. Definitions support typed categorization, renderer-backed transient previews, property editing, usage counts/navigation, detach and protected removal. Target and Table mode are immutable after creation, and Simple and Structured Table definitions are incompatible.

Matching is authored-value matching, not visual/effective equality: the candidate must be unlinked, have the compatible target/mode, and locally author every property in the definition with exact canonical persisted values; extra local properties are allowed. Bulk Attach recomputes current matches, attaches them atomically, removes only newly owned local properties, preserves local content/config and unrelated properties, and records one History action. Target Linked Style resource actions such as create, rename, property add/change/remove, detach and bulk attach participate in Editor History; continuous controls retain the existing coalescing behavior. Previews use transient representative elements through the shared renderer and resolver and are not persisted.

Switching from Style A to Style B uses destination ownership only: destination-defined properties take effect, while destination-omitted properties do not inherit or copy Style A values. Detach is different: it removes the relationship while preserving effective state by materializing required values locally.

## Import / Export

The application exports the canonical Presentation directly as readable JSON, using the configured instance display name as a filesystem-safe token:

```text
<presentation>.<instance-token>.json
```

Import performs:

```text
JSON.parse
→ PresentationSchema.parse
→ allocate a new root Presentation id
→ normalize imported internal IDs
→ remap typed references
→ PresentationSchema.parse
→ persist as a new private draft
```

Imported structural IDs are regenerated with short, type-aware diagnostic prefixes, so copy genealogy does not carry forward. Typed Text Style and Linked Style references are remapped; reserved/system identities and authored Scripted port IDs remain stable. Arbitrary authored strings are never searched or replaced. Normalization changes technical identity, not authored content or semantic structure. There is no transfer envelope, hidden compatibility schema or automatic migration layer.

## Root Definitions

Root Definitions provide structural normalization: they reduce repeated canonical structure and JSON/Firestore payload duplication, make reusable structural and aesthetic bases possible, and centralize edits to repeated structure. They are similar in purpose to CSS reuse, but own PresentationElement structure rather than only style properties.

The canonical model keeps `rootDefinitions` in the Presentation and associates a Slide by `rootDefinitionId` (falling back to `defaultRootDefinitionId`). A Root is created from the shared New → Slide | Root Definition flow, edited in the same Editor workspace, and managed through Custom Resources → This Presentation → Root Definitions. Slides expose the association in the Slide Inspector.

Root Definitions may authorize master Container receivers through `localChildTargetIds`; Slide-owned `localRootChildren` provide separate per-Slide content for those receivers. Runtime consumers materialize the effective tree without changing the referential canonical document. Draft persistence stores the complete canonical Presentation as `presentationJson`; import/export remaps Root identities and typed references deterministically, and publish/runtime preserve the referential model. `schemaVersion` remains literally `1`.

## Instance branding and deployment

For local development, configure the instance with:

```text
pnpm instantiate --name "<instance display name>"
```

For production builds, set the build environment variable:

```text
WEB_SLIDESHOW_DISPLAY_NAME="<instance display name>"
```

Studio and Player Vercel projects for the same instance should receive the same value.

## Persistence and publishing

Private drafts are stored in Firestore. Publishing creates immutable versions and a public publication pointer:

```text
private draft
  publication.publicationId
        │
        ▼
publishedPresentations/{publicationId}
  currentVersionId
        │
        ▼
publishedPresentations/{publicationId}/versions/{versionId}
```

Republishing never mutates an existing published version. The canonical Presentation is serialized as `presentationJson` at the persistence boundary and validated again on read.

Because Presentation data and published versions carry resource URLs, physically deleting a resource can leave broken references in a draft and in immutable published versions. No automatic repair or in-place published-version mutation is implemented; recovery and repair are planned work.

Private organization metadata and slide Notes remain outside the canonical Presentation.

### Pointed Notes

Pointed Notes are private metadata stored outside the canonical Presentation. The Editor authors numbered references with stable opaque identity, plain text and logical slide `x`/`y` coordinates. Editor-only Canvas markers are 32×32 logical units with a dark-red background and white number derived from array order; numbering is never persisted, and completed drags save the logical position.

Control reads Pointed Notes for the current slide and shows numbered textual references on desktop and mobile without marker overlays. Player, Watch, the renderer and publication do not consume private Notes. Legacy ordinary-note text remains only for persistence compatibility and is no longer a visible authoring or Control surface. The canonical `schemaVersion` remains `1`.

## Live presentation model

Transient live control uses Firebase Realtime Database while published content remains in immutable Firestore versions. Live state is account-scoped under `live/{ownerUid}/...`: authenticated Studio/Control surfaces use their own account UID, and a paired Player derives the same `ownerUid` from its persistent `playerBindings/{playerUid}` record. Pairing records remain separate from Live state. An authenticated owner may query and delete only its own bindings; deleting a binding returns that Player to temporary-PIN setup without changing its persistent anonymous `playerUid`. Different accounts can therefore run simultaneous independent Lives; multiple Players bound to the same account intentionally share that account's singleton Live.

Primary slide flow:

```text
Control desired slide state
→ RTDB
→ Player applies immutable published state
→ Player applied state / ACK
→ Control + Watch observe convergence
```

Other bounded Live contracts include:

- `live/{ownerUid}/galleryControl/<slot>` for one-way Gallery intent;
- `live/{ownerUid}/slideTransition` for presentation-slide transition mode;
- `live/{ownerUid}/playerControls` for Player control position/style/counter/animation;
- `live/{ownerUid}/playerLogs` for activation-scoped remote diagnostics mode;
- `live/{ownerUid}/plotAnimationAction/<plotSlot>` for boot-targeted Plot play/pause/reset actions;
- `live/{ownerUid}/shapeAnimationAction/<shapeSlot>` for boot-targeted Shape play/pause/reset actions;
- `live/{ownerUid}/checkboxControl/<slot>` for one-way Control → Player absolute Checkbox desired state; this is transient runtime state, not Presentation persistence;
- Scripted-specific runtime/input/report roots for declared ports.

Runtime state remains outside the canonical Presentation. The pairing boundary is also non-canonical and separate from Live:

```text
playerBindings/{playerUid}
playerPairingCodes/{pin}
playerPairingClaims/{playerUid}
```

The persistent Player identity, account binding and account-scoped Live do not change the Presentation contract; `schemaVersion` remains literally `1`.

**Production pairing acceptance (2026-10-09):** The user registered two Players, disconnected both, and successfully registered both again through the production Control/Player flow. PIN generation on the Android Player and the Control PIN form were manually verified after the fixes in PRs #242–#244. PR #242 corrected server-clock skew at PIN reservation; PR #243 replaced an unsupported `get()` read of RTDB `/.info/serverTimeOffset` with a one-shot `onValue()` subscription, verified against the real Firebase SDK/emulator; PR #244 moved the Control PIN form below the slide preview. These corrections and the reversible two-Player pairing flow are accepted in production. They do **not** establish independent Live isolation between two different accounts, which remains a separate release acceptance gate.

## Blocks

Blocks is a static didactic visual element inspired by mBlock/Tinkercad. Canonical state is a single `source` string; a handwritten parser produces a transient AST for shared static rendering.

Current grammar includes:

```text
\start(...)
\statement(...)
\scope(...){...}
\end(...)
\value(...)
\variable(...)
\logic(...)
```

Blocks is intentionally not an executable programming environment.

## Scripted

Scripted controlled interaction is complete through PR #133, with HTTPS image loading refined in PR #149.

The authored API is `ScriptedRuntime.ports`, independent of the instance display name and repository name. Source is never rewritten automatically.

Canonical authored state remains self-contained in the Presentation and includes declared `ports` in addition to `title`, `html`, `css` and `script`. Ports are explicit capabilities, not introspection of arbitrary authored JavaScript.

Authored code may call `ScriptedRuntime.ports.list()` to receive the element's declared ports in canonical order as read-only descriptors. This lets reusable Scripted elements adapt to their declared capabilities without exposing mutable runtime state.

Supported runtime semantics include:

- action ports;
- boolean state ports with `input`, `output` or `input-output` direction;
- number state ports with `input`, `output` or `input-output` direction and optional finite `min`/`max`/`step` guidance.

The Editor keeps source fields in local drafts and commits them through explicit **Apply / Run**. Control renders controls from declarations; Player owns runtime identity and validates activation/version/page/slot/element/port before bridging messages to the mounted sandbox.

The shared renderer keeps the permanent isolation boundary:

```text
sandbox="allow-scripts"
referrerpolicy="no-referrer"
fixed CSP
```

Scripted may load image resources from HTTPS origins in addition to `data:` and `blob:` while general networking and navigation channels remain blocked. `connect-src 'none'` still blocks fetch/XHR/WebSocket/EventSource, but `img-src https:` means sandboxed JavaScript can initiate image GET requests; this is a deliberately narrow image capability, not generic networking.

No same-origin permission, Firebase/session exposure, parent DOM access, storage, popup/top-navigation privileges, `eval`, `Function`, or JavaScript payload delivered through RTDB is allowed. Runtime state is transient and never persisted into the Presentation.

## Plot

Plot V1 started in PR #142 and its continuation is complete through PRs #146–#148.

The canonical `plot` element stores restricted mathematical intent rather than generated geometry. `@web-slideshow/math-source` owns parsing, semantic validation, bounded evaluation, sampling and math-space geometry; the shared renderer owns projection and visual output.

Current Plot capabilities include:

- explicit-y, explicit-x and implicit-2d sources;
- explicit-z 3D surfaces with static SVG wireframe projection;
- shared resizable/positioned element layout;
- configurable axes, colors, background and axis appearance;
- z-based 3D gradient;
- one optional canonical animation parameter with transient runtime bindings;
- local animation playback in runtime surfaces;
- Player-targeted remote **Play / Pause / Reset** from Control.

Plot animation remains a bounded Plot capability rather than a generic scripting system. Separate Plot elements own independent runtimes; multiple equations in one Plot share the same animation parameter.

Do not persist AST, generated samples, meshes, camera state or arbitrary executable JavaScript. Three.js/WebGL/Canvas are not part of the current Plot architecture.

Physical performance acceptance on the target Android interactive display with Firefox 116 remains pending because that hardware has not yet been available. The completed Android Player pairing smoke does not replace target-display performance acceptance. This is a release gate, not negative compatibility evidence.

## Shape

Shape is the canonical static vector-geometry element for authored rectangles, ellipses, triangles, polygons, stars, QR codes and custom path/SVG imports. Its persisted representation is either canonical path geometry or bounded generator intent; generated geometry is derived by the shared renderer and is not a second persisted representation.

Studio creates Shapes and exposes the bounded authoring flow through the Shape Inspector:

- Geometry: Rectangle, Ellipse, Triangle, Polygon, Star, QR Code and Custom path / SVG source; Triangle apex; Polygon point count, inner radius and rotation; raw SVG path-data (`d`) or a bounded static SVG importer; and QR Content, Error correction and Quiet zone when the generated QR geometry is selected;
- Animation: independent rotation, translation and skew channels, duration, loop and autoplay, with Apply / Reset and local Play / Pause / Reset preview controls;
- Size, Appearance, Effects and Interaction: shared size controls, None/Color/Gradient/Image fills (including image fit, crop and focal point), canonical effects, and the common interaction contract.

The Inspector order is Geometry → Transform → Animation → Size → Appearance → Effects → Interaction. Authored Transform provides Translate X, Translate Y and Rotation; Shape animation is a bounded runtime capability with translate → rotate → skew transform order and composes after authored Transform. It does not add scale, easing, keyframes or morphing.

SVG is an authoring/import format, not a second persisted document model. Raw SVG `d` data is normalized into canonical `ShapePathCommand[]`. Supported static SVG is parsed inertly in Studio and normalized into canonical Shape geometry, style and effects. The bounded structural subset is `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline` and `polygon`; compatible inherited `fill`, `stroke`, `stroke-width`, `fill-rule` and `opacity` are supported. Importer-boundary color keywords include `black`, `white` and `transparent`, normalized to canonical HEX/RGBA values rather than persisted as CSS names.

Supported SVG 2D transforms — `matrix(...)`, `translate(...)`, `scale(...)`, `rotate(...)`, `skewX(...)` and `skewY(...)` — are flattened into canonical geometry during import. A source transform such as `rotate(-45 ...)` is not the Shape's authored Transform and does not remain as a source transform string. One supported visual layer keeps the selected element as a Shape; multiple visual layers materialize it as a Container in stack mode with ordered editable Shape children using the existing stack/fit composition system. Compound import is unavailable while the selected Shape owns authored Transform or Animation, because decomposing those semantics into child Shapes would not be faithful; reset them first.

Shape uses the shared renderer in Studio preview, Library thumbnails, export and published Player output. Appearance supports fill, Border, Rounded corners and Effects. For QR, modules remain square and have no individual Border stroke; the white background surface and outer Border frame share the same Rounded corners radius. Border supports color, gradient, solid, dashed, dotted and radius, and Gradient Border + Rounded corners remains one rounded gradient stroke. Shadow remains a Shape-level effect. A compatible source link can create an editable generated QR Shape next to the source. This does not automatically migrate existing QR Images, and QR geometry is never persisted as generated path data.

Unsupported or unsafe SVG content is rejected rather than silently persisted or executed. This includes representative capabilities such as `script`, `foreignObject`, `image`, `use`, external references, event-handler attributes, CSS/style markup, text, filters, masks, clip paths, patterns and unsupported paint servers; the list is not intended to be exhaustive. No raw SVG/XML, source transform string or source primitive tag is persisted. After Apply, the Presentation owns only canonical Container, Shape, geometry, style, effect and layout data as applicable. Shape does not use Linked Styles or Custom Library Shape recipes.

Control sends Shape Play / Pause / Reset through the separate `live/shapeAnimationAction/<shapeSlot>` channel. The channel is independent from Plot animation, targets the published boot/version/slide/Shape occurrence, and carries transient runtime intent only; it does not change the canonical Presentation.

Future parameterized geometry such as arrows, braces, speech balloons and thought balloons requires a separate semantic-generator architecture checkpoint. It is not folded into the current Shape contract, and `schemaVersion` remains literally `1`.

## Fonts

Font authoring was refined in PR #150 without changing the canonical schema or renderer contract.

`typography.fontFamily` is one authored family-name string. The Studio provides an editable field with Presentation FontResource families as suggestions, so a family such as `MS Sans Serif` may be authored even when no FontResource exists. In that case the browser uses the named family only if it is available in the runtime environment; the application does not search the internet or enumerate installed fonts.

Portable fonts use the existing canonical path:

```text
Presentation.resources.fonts
→ renderer-generated @font-face
→ matching typography.fontFamily
```

The managed font path is current for Custom Library file uploads:

```text
Custom Library TTF / WOFF2 upload
→ Vercel Blob managed asset storage
→ materialize into Presentation.resources.fonts
→ renderer-generated @font-face
```

Fonts manages font-face registrations with persisted provenance for managed uploads, CDN sources and external URLs. CDN and external URL faces can be removed directly through Fonts. Managed-upload faces remain linked to their Storage objects by exact identity, but removing a managed family in Fonts currently removes only the family registration; the physical Blobs must still be deleted separately through Uploaded Files. Coordinating those actions as one deletion is a known follow-up.

FontResource removal is blocked while the family is referenced by any current canonical typography-bearing location, including nested Topics/Table ContentSlots, Code, Terminal body/title, Text Styles and Linked Styles.

PRs #213–#215 established managed asset storage, Custom Library TTF/WOFF2 upload and the migration of managed binary storage from Firebase Storage to Vercel Blob. Firebase Storage is not the current managed binary provider.

PR #216 exposes Presentation font resources inside Scripted. Scripted reuses `Presentation.resources.fonts` and the canonical `renderFontResources()` output, injecting renderer-owned font CSS into the Scripted `srcdoc`. The sandbox remains `allow-scripts` without `allow-same-origin`; `connect-src` remains `'none'`; `font-src` permits `https:` and `data:`. PR #216 did not expand `media-src` to HTTPS.

Library thumbnails already render FontResources through `PresentationThumbnailPreview`, the shared renderer and Presentation context. The preview reuses `renderFontResources(preview.presentation.resources?.fonts)`, and the resulting `style[data-presentation-font-resources]` is covered by tests. This parity is implemented, not a pending backlog item.

Direct manual FontResource creation under **This Presentation** remains deferred; the current workflow is Custom Library → Presentation materialization.

## Player options and Maintenance

PR #134 added activation-scoped Player presentation options and remote logs control.

Control can configure:

- slide transition: Fade / Slide / None;
- Player control position;
- Player control style;
- counter On / Off;
- Player control-bar animation.

Maintenance discovers connected Players from existing boot-scoped presence leases and broadcasts only the desired logs boolean. Each Player owns and rewrites its own URL: enabling logs adds/replaces `logs=true`; disabling logs removes all query parameters while preserving path/hash. URL equality prevents reload loops.

RTDB rules for the historical global forms of `slideTransition`, `playerControls` and `playerLogs` were explicitly deployed after validation. The current implementation scopes these contracts under `live/{ownerUid}/...`; production two-account acceptance for this cutover remains pending.

## Mobile surfaces

The accepted mobile Library and Control layout was recovered on current `main` after PR #134.

Current product rule for the compact Player settings control:

- Player Settings is desktop-only;
- Previous, Next, Fullscreen and End remain available in mobile Control;
- responsive behavior is CSS/layout-owned rather than user-agent/device sniffing.

An iPhone 14 Plus is a concrete mobile acceptance device used during current development. Breakpoint changes should still be evidence-driven rather than device-specific hacks.

## Topics

Topics refinement is complete in PR #152.

Canonical Topics remains recursively structural rather than introducing a second list contract:

```text
TopicsElement
→ TopicItem[]
   ├── content: ContentSlot
   │   └── children: PresentationElement[]
   └── children: TopicItem[]
```

The canonical model supports three list presentation kinds—`unordered`, `ordered` and `checkbox`—within the same recursive `TopicItem` / `ContentSlot` architecture, alongside marker appearance, item spacing, element typography/style/layout and arbitrary canonical child elements. Checkbox is another presentation kind of Topics, not a new element. Its local `checkboxMode` supports two-state or three-state behavior; when omitted, it effectively behaves as two-state. `markerColor` is reused as the Checkbox accent color. Studio authoring still limits creation of structural `TopicItem.children` to depth 5; deeper canonical documents remain loadable/renderable/persistable.

Checkbox runtime marks are transient and are not persisted in `TopicItem`, the Presentation or History. Control can send an absolute Checkbox state to Player through the bounded Live contract; direct Player interaction remains local and is not reported back to Control. Runtime checked state is therefore not part of the canonical JSON.

The refinement line added strict `TopicItem` validation, structural sibling reorder, deterministic indent/outdent, contextual hierarchy controls and a simplified Element Tree projection. The first usable Text child acts as the Topic row label and is implicit in the tree; additional Text and non-Text ContentSlot children remain ordinary canonical rows. Structural hierarchy is changed through dedicated hierarchy controls rather than by dragging the primary label Text.

The audit did not justify a second ContentSlot authoring model or a renderer/appearance redesign. Direct Topics consumption of Presentation Text Styles remains deferred. Cross-cutting canonical ID-integrity work remains separate from Topics.

## Embed

Embed refinement is complete in PR #154.

The Editor authors an absolute http/https `src`, required accessibility `title`, shared surface appearance/effects, positioned/resizable layout, and an optional Embed-specific viewport:

```text
viewport?
├── zoom?    0.1 .. 4     // 1 = 100%
├── top?     >= 0 px
├── right?   >= 0 px
├── bottom?  >= 0 px
└── left?    >= 0 px
```

Defaults are pruned: `zoom: 1`, zero edges and an empty `viewport` are not persisted. The Studio presents Zoom as a percentage and groups Top/Right/Bottom/Left as **Framing / Enquadramento**.

The shared renderer implements provider-neutral framing with a clipped application-owned viewport and transform-based scaling, without accessing provider DOM. This keeps compatibility with Firefox 116 and cross-origin content while allowing a larger or smaller internal iframe viewport to be framed inside the authored Embed box.

The fixed renderer-owned iframe policy remains:

```text
sandbox="allow-scripts allow-forms allow-same-origin"
allow="fullscreen"
referrerpolicy="strict-origin-when-cross-origin"
loading="lazy"
```

`allow-same-origin` is intentionally not author-configurable. Manual testing demonstrated that globally removing it breaks ordinary external web applications that rely on their own origin capabilities; cross-origin providers still remain cross-origin relative to the application. Same-origin application URLs remain a focused security-review concern rather than a reason to weaken external-provider compatibility globally.

Provider refusal via `X-Frame-Options` or CSP `frame-ancestors` is a provider/browser restriction, not something the application should bypass.

PR #154 also fixed the Control presenter preview so stateful iframe DOM is preserved across unrelated one-second shell rerenders. Renderer hydration is separated from Gallery projection, and a real iframe node-identity regression protects the invariant. Manual acceptance with Blockly Games confirmed provider compatibility, viewport framing and stable Control behavior.

## Current completed refinement line

Recent merged work includes:

- Gallery V1 across Studio, Player, RTDB and Control;
- Maintenance & Diagnostics D0–D2 with Player presence and bounded recovery;
- Firestore serialization hardening for deep canonical Presentations;
- grammar-based Blocks visual authoring;
- Typography/Text Style usage and target-aware association behavior;
- Image Inspector and Delete→Enter ergonomics;
- shared application chrome for Maintenance;
- Editor Resource Controls polish;
- Scripted declared action/boolean/number ports with Player bridge and Control stateful controls (PR #133);
- Player slide transitions, Player control options and remote Maintenance logs (PR #134);
- recovered mobile Library/Control layout with Player Settings desktop-only;
- Terminal/Code/Simple Table typography and color refinement (PR #138);
- Terminal title appearance/typography and shared inline RichText authoring (PRs #139–#140);
- Terminal title font size (PR #141);
- Plot V1 (PR #142);
- deterministic Studio test debt closure, tests-only (PR #144);
- Plot continuation: 3D, appearance, animation and authoring/runtime refinements (PR #146);
- Plot remote Play/Pause/Reset controls (PR #147);
- Plot axis color/opacity refinement (PR #148);
- Scripted external HTTPS image capability with bounded CSP semantics (PR #149);
- manual font-family authoring and complete FontResource usage protection (PR #150);
- Topics structural authoring refinement and Element Tree simplification (PR #152);
- Embed viewport framing, provider compatibility and stable Control preview DOM (PR #154).
- managed asset storage foundation (PR #213);
- Custom Library TTF/WOFF2 font upload (PR #214);
- managed binary storage migration from Firebase Storage to Vercel Blob (PR #215);
- Presentation FontResources exposed inside the Scripted sandbox with the existing renderer-owned security boundary (PR #216).
- Editor History / Undo-Redo over canonical Presentation snapshots, with semantic actions and a 30-action session bound.
- Root-backed Slide-local Container delete/preserve correction: compatible Containers authored in `localRootChildren` now use the existing owner-aware tree resolution; the preserve mutation path, child IDs/order/payload, destructive deletion and canonical Root Definition protection remain unchanged.
- parameterized Container Background Patterns with Pattern-owned colors, Size, Rotation and an expanded 14-preset catalog;
- Pattern Color / Palette / Linked Container Style support, with preset identity remaining Studio-only and canonical documents remaining referential/parameterized;
- Background-owned masking for Dashed Paper and Cross, keeping Container Background independently authored;
- Container foreground Color inheritance for Text, Topics, Table text, nested Containers and eligible Topics markers, with authored, inherited and theme-default Inspector semantics and no persisted effective child Color;
- Plot axis-label refinement: explicit Axis Color > Container foreground > theme primary for 2D and 3D labels, with the 2D x label framed beyond the mathematical endpoint without changing curve geometry.

### Historical Storage rebuild acceptance — integrated

- Checkpoint 1 + 1B: canonical UUID/extension upload identity, shared MIME contract, durable upload intents and conservative physical reconciliation;
- Checkpoint 2A: unified Uploaded Files inventory and interface, previews, search, filters, Fonts separation and font-source provenance;
- Checkpoint 2B: persistent protection, individual physical deletion and recoverable deletion lifecycle.

These checkpoints were integrated into `main` through the Storage lifecycle work in PR #253 and its follow-ups. The Product Owner manually accepted inventory, PNG MIME/path behavior, protection and physical deletion at that historical checkpoint (implementation checkpoint commit: `7d10600586911e7abc6002d28e22e05a8130b441`). This historical acceptance is not evidence that the later Fonts/Uploaded Files deletion flow is fully unified or that every managed-font availability case has passed production acceptance. The latest deletion-hardening validation recorded for that checkpoint was 263 focused tests, 12 Firestore emulator tests, Studio typecheck and Studio build.

Historical suite counts belong to their respective checkpoints and should not be treated as the current expected total. Feature closure continues to require focused tests, relevant typechecks, `git diff --check`, remote review and manual acceptance where applicable.

## Development

Requirements:

- Node.js `>=24 <25`;
- pnpm `10.28.0`.

Typical validation:

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

Firebase Web configuration is documented in `.env.example`. RTDB rule changes live in `database.rules.json` and require an explicit Firebase rules deployment; a Vercel application deploy does not deploy Firebase rules.

## Project workflow

Development is audit-first and checkpoint-driven:

```text
AUDIT
→ EVIDENCE
→ DECISION
→ IMPLEMENT
→ TEST
→ review the real remote SHA/diff
→ manual acceptance where visual/runtime behavior requires it
→ branch closure
→ PR / merge
→ verify remote merge
→ POST-MERGE LOCAL CLOSURE
```

Before a PR is opened, the completed branch is closed technically: audit the entire branch diff against current `main`, confirm expected files/scope, run the relevant final suite/typecheck/diff-check, and confirm a clean worktree. New failures discovered during closure are audited causally before any patch.

After every PR + merge, the local repository must return to the current `main` before another work area starts:

```text
git fetch origin --prune
git switch main
git pull --ff-only origin main
```

Then verify:

```text
branch == main
HEAD == origin/main
worktree clean
```

If fetch/switch/pull fails or the repository is unexpectedly dirty, stop and report rather than repairing history automatically. Never create the next feature branch from a stale local `main`.

Authority order for implementation work is:

```text
current code in main
→ tests
→ canonical contracts / renderer ownership
→ README / ROADMAP / current handoff
→ historical branches / old handoffs / memory
```

Search and reuse existing ownership before creating new states, abstractions or protocols.

Repository execution rules live in `AGENTS.md`. Operational handoffs are provided explicitly between work areas and must always be revalidated against the real current `main`.

## Roadmap

See [`ROADMAP.md`](./ROADMAP.md) for chronology and the active execution queue.

Current milestone state:

```text
Editor History / Undo-Redo                         ✅
Published archived Presentation deletion (#170)    ✅
Container preserve-children deletion (#171)       ✅
Historical identity cleanup (#172)                ✅
Import-time ID normalization (#173)                ✅
Root Definitions / structural normalization              ✅
Table Size                                               ✅
Divider gradient                                         ✅
Linked Styles target expansion                           ✅
Text Effects ✅
Pointed Notes ✅
Root-backed Container preserve-children correction        ✅
Player pairing: two Players / disconnect / re-pair (#242–#244) ✅
Storage rebuild Checkpoints 1 + 1B, 2A, 2B — locally implemented and manually accepted; branch closure pending
NEXT: complete Storage rebuild branch closure and open its separate PR
```

The preceding close checkpoint retired the obsolete Container Children Fit runtime and authoring machinery while retaining historical `layout.children.fit` documents as loadable/renderable compatibility input. It also modernized the self-contained `/demo` from the accepted presentation JSON without making that JSON a production runtime dependency, and kept neutral demo roots at the logical slide viewport. Its Player PIN lifecycle and target-display acceptance gates belong to that historical checkpoint.

Completed execution order from the preceding work area:

1. Table Size ✅
2. Divider gradient ✅
3. Linked Styles target expansion ✅
4. Text effects: gradient fill / shadow / glow ✅
5. Pointed Notes ✅
6. Root-backed Container preserve-children correction ✅

Text Effects are complete: canonical Text Fill supports Color or Gradient; Shadow remains glyph-based; Glow is an external glyph halo; palette references, publication and the shared renderer preserve canonical meaning across authoring and playback.

Broader Diagnostics and Audience/Watch expansion remain evidence-driven. The current product backlog is organized in [`ROADMAP.md`](./ROADMAP.md) as **Conceptualization** (integrated AI, HTML export, Forms) and **Enhancements** (Inspector layout consistency, specific border radii, self alignment, Player hardening with local history, Watcher IDs and Player Legacy). These are deferred candidates, not accepted specifications or a selected next checkpoint. Earlier deferred candidates, including a cross-cutting audit and direct This Presentation FontResource authoring, remain recorded in the roadmap.
