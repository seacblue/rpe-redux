/* eslint-disable max-lines -- workspace messages share one catalog contract and stay paired with the Chinese catalog. */
/**
 * The workspace surface: the timeline header, the canvas stage, the welcome
 * page and the dialogs the shell renders around them.
 *
 * Generic words are not repeated here: the modal's delete and apply buttons and
 * its close tooltip are the same words everywhere and come from `common.*`.
 */
export default {
  "workspace.loading.title": "Loading chart…",
  "workspace.loading.failed": "Unable to open chart",
  "workspace.loading.progress": "Chart loading progress",
  "workspace.loading.solution": "Solution",
  "workspace.loading.errorCode": "Error code",
  "workspace.loading.read": "Reading file",
  "workspace.loading.unpack": "Reading package",
  "workspace.loading.notes": "Parsing notes",
  "workspace.loading.events": "Parsing events",
  "workspace.loading.content": "Parsing chart objects",
  "workspace.loading.render": "Rendering first frame",
  "workspace.loading.parse": "Validating chart",
  "workspace.loading.textures": "Loading textures",
  "workspace.loading.audio": "Loading audio",
  "workspace.loading.ready": "Ready",
  "workspace.document.compatibility.title": "Chart conversion",
  "workspace.document.compatibility.description":
    "RPE {version} must be converted to the current format. Exports may no longer open in the original editor.",
  "workspace.document.compatibility.descriptionUnknown":
    "This file has no usable RPE version. Conversion is required; exports may no longer open in the original editor.",
  "workspace.document.compatibility.detail":
    "Converts the chart to RPE {version} and fills {count} missing line field(s).",
  "workspace.document.compatibility.convert": "Convert and open",
  "workspace.document.compatibility.cancel": "Cancel",
  "workspace.document.compatibility.newerTitle": "Newer chart version",
  "workspace.document.compatibility.newerDescription":
    "Made with Redux {version}; this app is {current}. Some fields may be ignored.",
  "workspace.document.compatibility.openAnyway": "Open anyway",
  "workspace.document.occupancy.title": "Unable to open chart",
  "workspace.document.occupancy.description":
    '"{name}" may be unavailable because another RPE Redux instance is using it. Force opening may close the other instance.',
  "workspace.document.occupancy.forceOpen": "Force open",
  "workspace.document.occupancy.cancel": "Do not open",
  "workspace.document.occupancy.forceFailed":
    "This chart could not be force-opened. Close the editor using it and try again.",
  "workspace.document.error.createCancelled": "Document creation was cancelled by an extension.",
  "workspace.document.error.openCancelled": "Document opening was cancelled by an extension.",
  "workspace.document.error.closeCancelled": "Document closing was cancelled by an extension.",
  "workspace.document.error.pathUnavailable":
    "Path documents are only available in the desktop runtime.",
  "workspace.document.error.bytesMissing": "No document bytes were provided.",
  "workspace.document.error.noDocument": "No document is open.",
  "workspace.document.error.readOnly": "This chart is read-only.",
  "workspace.document.error.saveFailed": "The document was not saved.",
  "workspace.document.error.libraryRevisionConflict":
    "The library project changed in another edit, so this save was not applied.",
  "workspace.document.saving": "Saving chart…",
  "workspace.document.error.saveBaselineUnavailable":
    "The document's disk baseline could not be read, so the save was not applied.",
  "workspace.document.error.saveSessionMissing": "The save session expired before it completed.",
  "workspace.document.error.saveAssetsBinaryRequired":
    "Document resources must be sent as binary data.",
  "workspace.document.error.invalidSaveAssetData": "The document resource data is invalid.",
  "workspace.document.error.saveExportDirectoryRequired":
    "Choose an export directory before extracting document resources.",
  "workspace.document.error.saveAssetMissing": "A document resource is missing.",
  "workspace.document.error.duplicateSaveAsset": "A document resource was uploaded twice.",
  "workspace.document.error.saveDestinationExists":
    "A document resource already exists at the export destination.",
  "workspace.document.error.saveAssetFilenameMissing": "A document resource path has no file name.",
  "workspace.document.error.unsafeSaveAssetPath":
    "This chart references a file outside its folder, so it cannot be packaged. Copy external resources into the chart folder, then save again.",
  "workspace.document.error.saveConflict":
    "The file changed on disk, so the save was not applied. Your current edits are still open.",
  "workspace.document.notice.externalResources":
    "This chart may reference files outside its folder. External files are not loaded by default; copy them into the chart folder before opening or saving as PEZ.",
  "workspace.document.externalResources.title": "External files are not loaded",
  "workspace.document.externalResources.description":
    "This chart references {count} file(s) outside its document folder. They stay unloaded unless you allow them for this document.",
  "workspace.document.externalResources.more": "{count} more",
  "workspace.document.externalResources.allow": "Allow and reopen",
  "workspace.document.externalResources.keep": "Keep unloaded",
  "workspace.document.externalResources.unavailableTitle": "Some files cannot be allowed",
  "workspace.document.externalResources.unavailableDescription":
    "{count} reference(s) cannot be authorized because their paths leave the document folder. They stay unloaded.",
  "workspace.document.diskChange.title": "Document changed on disk",
  "workspace.document.diskChange.cleanBody":
    "Another program modified this file. Reload the disk copy or keep your local version?",
  "workspace.document.diskChange.dirtyBody":
    "Another program changed this document or one of its resources while you have local edits. Choose carefully.",
  "workspace.document.diskChange.limitation":
    "Automatic three-way merge and full resource-aware undo are not available yet.",
  "workspace.document.diskChange.reload": "Reload from disk",
  "workspace.document.diskChange.keepLocal": "Keep local version",
  "workspace.document.diskChange.saveAs": "Save local version as…",
  "workspace.document.diskChange.stale":
    "The document changed again before that choice could be applied. Nothing was discarded.",
  "workspace.document.diskChange.retained":
    "The local version was kept. Save it explicitly or use Save As when ready.",
  "workspace.dialogs.timelineMenu": "Timeline menu",
  "workspace.dialogs.addMarker": "Add a time marker",
  "workspace.dialogs.addMarkerHere": "Add a time marker here",
  "workspace.dialogs.splitTrajectory": "Split the curve trajectory",
  "workspace.dialogs.deleteMarker": "Delete this marker",
  "workspace.dialogs.editMarker": "Edit a time marker",
  /** The dialog's "neither apply nor delete, just get me out" button. */
  "workspace.dialogs.dismiss": "Cancel",
  "workspace.timeline.historyTooltip": "{label}, {count} affected objects",
  "workspace.scripts.source": "Provided by {source}",
  "workspace.scripts.run": "Run",
  "workspace.scripts.parameters.title": "Run {script} with parameters",
  "workspace.scripts.parameters.fields": "Fields: {value}",
  "workspace.scripts.parameters.functions": "Functions: {value}",
  "workspace.scripts.parameters.judgeLine.option": "Line {index}, {name}",
  "workspace.scripts.parameters.judgeLine.allocate": "Assign free judge line",
  "workspace.scripts.parameters.judgeLine.allocateHint":
    "Choose a free judge line for this parameter. Reuse an empty line and add one only when none is free.",
  "workspace.scripts.parameters.judgeLine.createdName": "Script line",
  "workspace.scripts.parameters.judgeLine.remove": "Remove unused script line",
  "workspace.scripts.parameters.judgeLine.modeLabel": "Judge-line input mode",
  "workspace.scripts.parameters.judgeLine.mode.exact": "Exact",
  "workspace.scripts.parameters.judgeLine.mode.range": "Range",
  "workspace.scripts.parameters.judgeLine.mode.global": "Global",
  "workspace.scripts.parameters.judgeLine.mode.exactHint":
    "Use exactly the lines written here, in this order.",
  "workspace.scripts.parameters.judgeLine.mode.rangeHint":
    "Write candidate lines; the host randomly picks the required amount.",
  "workspace.scripts.parameters.judgeLine.mode.globalHint":
    "Ignore written lines; the host randomly picks from every line in the chart.",
  "workspace.scripts.parameters.judgeLine.placeholder":
    "Line list or folder name, e.g. 1,3:5 or Chorus",
  "workspace.scripts.parameters.judgeLine.globalHint":
    "Randomly pick {count} line(s) from every judge line in the chart when the script runs.",
  "workspace.scripts.recipe.distributeNotes": "Distribute notes",
  "workspace.scripts.recipe.distributeNotesDescription":
    "Place selected notes between two X positions.",
  "workspace.scripts.recipe.staggerEvents": "Stagger events",
  "workspace.scripts.recipe.staggerEventsDescription": "Offset the selected event values.",
  "workspace.scripts.recipe.fadeNotes": "Fade notes",
  "workspace.scripts.recipe.fadeNotesDescription": "Scale the alpha of selected notes.",
  "workspace.scripts.recipe.sequenceNotes": "Sequence note X",
  "workspace.scripts.recipe.sequenceNotesDescription":
    "Write a repeating X sequence in time order for stairs, waves, and repeated patterns.",
  "workspace.scripts.recipe.randomizeNotes": "Add controlled jitter",
  "workspace.scripts.recipe.randomizeNotesDescription":
    "Add a bounded random X offset to the selected notes; preview the result before applying.",
  "workspace.scripts.recipe.cycleNotesThroughLines": "Cycle notes through lines",
  "workspace.scripts.recipe.cycleNotesThroughLinesDescription":
    "Write line indices in time order, such as 0,1,2, for quick multi-line patterns.",
  "workspace.scripts.recipe.speedCurveNotes": "Generate a note-speed curve",
  "workspace.scripts.recipe.speedCurveNotesDescription":
    "Generate a per-note speed curve; zero-speed Holds may differ between players.",
  "workspace.scripts.recipe.createLineFolder": "Create a line folder",
  "workspace.scripts.recipe.createLineFolderDescription":
    "Create a named folder and move the chosen judge lines into it in one undoable edit.",
  "workspace.scripts.studio.title": "Script studio",
  "workspace.scripts.studio.subtitle":
    "Select objects, preview the change, then apply one undoable operation.",
  "workspace.scripts.studio.listHint": "Select a script to inspect its executable shape.",
  "workspace.scripts.studio.listCount": "{count} scripts",
  "workspace.scripts.studio.selectTitle": "Select a script",
  "workspace.scripts.studio.select": "Choose a script to inspect its source and block projection.",
  "workspace.scripts.studio.details": "Script details",
  "workspace.scripts.studio.blocks": "Block preview",
  "workspace.scripts.studio.block": "{operation}",
  "workspace.scripts.studio.blockCount": "{count} blocks",
  "workspace.scripts.studio.noBlocks": "This script has no blocks to display.",
  "workspace.scripts.studio.source": "Source",
  "workspace.scripts.studio.raw": "View raw step",
  "workspace.scripts.studio.implementation": "Execution logic",
  "workspace.scripts.studio.target.notes": "Notes",
  "workspace.scripts.studio.target.events": "Events",
  "workspace.scripts.studio.target.api": "API call",
  "workspace.scripts.studio.target.builtinCode": "Built-in code",
  "workspace.scripts.studio.target.control": "Control",
  "workspace.scripts.studio.operation.mirrorX": "Mirror X coordinate",
  "workspace.scripts.studio.operation.mirrorMidpoint": "Mirror around midpoint",
  "workspace.scripts.studio.operation.toggleSide": "Toggle side",
  "workspace.scripts.studio.operation.sideUp": "Move to upper side",
  "workspace.scripts.studio.operation.sideDown": "Move to lower side",
  "workspace.scripts.studio.operation.setReal": "Set as real note",
  "workspace.scripts.studio.operation.setFake": "Set as fake note",
  "workspace.scripts.studio.operation.toTap": "Convert to Tap",
  "workspace.scripts.studio.operation.toFlick": "Convert to Flick",
  "workspace.scripts.studio.operation.toDrag": "Convert to Drag",
  "workspace.scripts.studio.operation.toHold": "Convert to Hold",
  "workspace.scripts.studio.operation.builtinCode": "Built-in code block",
  "workspace.scripts.studio.operation.unknown": "{operation}",
  "workspace.scripts.studio.operation.if": "If",
  "workspace.scripts.studio.operation.repeat": "Repeat",
  "workspace.scripts.studio.operation.forEach": "For each selection item",
  "workspace.scripts.studio.operation.batch": "Batch edit",
  "workspace.scripts.studio.operation.transaction": "Transaction request",
  "workspace.scripts.studio.operation.move": "Move object",
  "workspace.scripts.studio.operation.clone": "Clone object",
  "workspace.scripts.studio.operation.setSelection": "Change selection",
  "workspace.scripts.studio.operation.switchLine": "Switch active line",
  "workspace.scripts.studio.operation.setBpm": "Edit BPM",
  "workspace.scripts.studio.operation.timing": "Edit timing",
  "workspace.scripts.studio.operation.lineGroup": "Edit line group",
  "workspace.scripts.studio.operation.marker": "Edit marker",
  "workspace.scripts.studio.operation.shaderEvent": "Edit shader event",
  "workspace.scripts.studio.operation.effect": "Edit shader effect",
  "workspace.scripts.studio.targetLabel": "Target",
  "workspace.scripts.studio.operationLabel": "Operation",
  "workspace.scripts.studio.editor.batch": "Batch edit step",
  "workspace.scripts.studio.editor.transaction": "Transaction step",
  "workspace.scripts.studio.editor.protocolPayload": "Public protocol payload",
  "workspace.scripts.studio.addBlock": "Add block",
  "workspace.scripts.studio.addIf": "Add condition",
  "workspace.scripts.studio.addRepeat": "Add loop",
  "workspace.scripts.studio.removeBlock": "Remove block",
  "workspace.scripts.studio.moveUp": "Move up",
  "workspace.scripts.studio.moveDown": "Move down",
  "workspace.scripts.studio.repeatCount": "Repeat count",
  "workspace.scripts.studio.conditionSource": "Scope",
  "workspace.scripts.studio.conditionTest": "Condition",
  "workspace.scripts.studio.condition.source.selection": "Current selection",
  "workspace.scripts.studio.condition.source.chart": "Whole chart",
  "workspace.scripts.studio.condition.test.hasAny": "Has objects",
  "workspace.scripts.studio.condition.test.isEmpty": "Has no objects",
  "workspace.scripts.studio.condition.test.count": "Object count",
  "workspace.scripts.studio.condition.operator": "Comparison",
  "workspace.scripts.studio.condition.operator.equal": "equals",
  "workspace.scripts.studio.condition.operator.notEqual": "does not equal",
  "workspace.scripts.studio.condition.operator.less": "is less than",
  "workspace.scripts.studio.condition.operator.lessOrEqual": "is at most",
  "workspace.scripts.studio.condition.operator.greater": "is greater than",
  "workspace.scripts.studio.condition.operator.greaterOrEqual": "is at least",
  "workspace.scripts.studio.condition.countValue": "Count value",
  "workspace.scripts.studio.thenBranch": "Then",
  "workspace.scripts.studio.elseBranch": "Else",
  "workspace.scripts.studio.addElse": "Add else branch",
  "workspace.scripts.studio.removeElse": "Remove else branch",
  "workspace.scripts.studio.body": "Loop body",
  "workspace.scripts.studio.emptyBranch": "This branch has no blocks yet.",
  "workspace.scripts.studio.traversalEnd": "End of traversal",
  "workspace.scripts.studio.exact": "Block script",
  "workspace.scripts.studio.code": "Source script",
  "workspace.scripts.studio.exactStatus": "Editable blocks",
  "workspace.scripts.studio.partialStatus": "Partial recognition",
  "workspace.scripts.studio.partial": "Partially recognized; manual confirmation is required.",
  "workspace.scripts.studio.partialHint": "Inferred block; it is not guaranteed to be executable.",
  "workspace.scripts.studio.builtinCode":
    "This source is preserved as a built-in code block; only explicit Steps can become editable blocks.",
  "workspace.scripts.studio.builtinCodeHint":
    "The source is preserved as one block instead of being split into guessed blocks.",
  "workspace.scripts.studio.noSource": "The extension did not expose readable source code.",
  "workspace.scripts.studio.searchPlaceholder": "Search scripts",
  "workspace.scripts.studio.filter.label": "Filter scripts by source",
  "workspace.scripts.studio.filter.emptyTitle": "Every source is filtered out",
  "workspace.scripts.studio.filter.empty":
    "Enable a source in the filter above to see its scripts again.",
  "workspace.scripts.studio.recipes": "Common chart actions",
  "workspace.scripts.studio.extensions": "Extension scripts",
  "workspace.scripts.studio.folder.mirror": "Mirror & symmetry",
  "workspace.scripts.studio.folder.position": "Position & side",
  "workspace.scripts.studio.folder.note": "Note types",
  "workspace.scripts.studio.folder.recipes": "Common chart actions",
  "workspace.scripts.studio.folder.extensions": "Extension scripts",
  "workspace.scripts.studio.noMatch": "No matching scripts",
  "workspace.scripts.studio.preview.title": "Review before applying",
  "workspace.scripts.studio.preview.description":
    "This is a detached structural preview; nothing is written until you confirm.",
  "workspace.scripts.studio.preview.affected": "Affected objects",
  "workspace.scripts.studio.preview.changed": "Actual changes",
  "workspace.scripts.studio.preview.fingerprint": "Plan fingerprint",
  "workspace.scripts.studio.preview.apply": "Apply changes",
  "workspace.scripts.studio.preview.cancel": "Cancel preview",
  "workspace.scripts.studio.preview.emptySelection":
    "Nothing is selected. Select notes or events first.",
  "workspace.scripts.studio.preview.error": "Could not create preview: {reason}",
  "workspace.scripts.studio.preview.stale":
    "The chart changed after preview. Create a new preview.",
  "workspace.scripts.studio.preview.applied": "Applied; {count} objects affected",
  "workspace.scripts.studio.preview.unchanged": "The preview would not change anything",
  "workspace.scripts.studio.preview.planId": "Plan {value}",
  "workspace.scripts.studio.nodePalette": "Script nodes",
  "workspace.scripts.studio.nodePaletteHint": "Click or drag a node onto the canvas.",
  "workspace.scripts.studio.nodeCategory.control": "Control",
  "workspace.scripts.studio.nodeCategory.notes": "Notes",
  "workspace.scripts.studio.nodeCategory.events": "Events",
  "workspace.scripts.studio.nodeCategory.selection": "Selection",
  "workspace.scripts.studio.nodeCategory.actions": "Public actions",
  "workspace.scripts.studio.node.if": "If",
  "workspace.scripts.studio.node.repeat": "Repeat",
  "workspace.scripts.studio.node.forEach": "For each selection item",
  "workspace.scripts.studio.node.notice": "Show notice",
  "workspace.scripts.studio.node.defineVariable": "Define variable",
  "workspace.scripts.studio.node.setVariable": "Set variable",
  "workspace.scripts.studio.node.for": "For loop",
  "workspace.scripts.studio.node.while": "While loop",
  "workspace.scripts.studio.node.assignNote": "Edit note fields",
  "workspace.scripts.studio.node.assignLine": "Edit judge-line fields",
  "workspace.scripts.studio.node.assignEvent": "Edit event fields",
  "workspace.scripts.studio.node.createNote": "Create note",
  "workspace.scripts.studio.node.createEvent": "Create event",
  "workspace.scripts.studio.node.createLine": "Create judge line",
  "workspace.scripts.studio.node.editMetadata": "Edit chart metadata",
  "workspace.scripts.studio.node.updateNote": "Edit note",
  "workspace.scripts.studio.node.updateEvent": "Edit event",
  "workspace.scripts.studio.node.updateLine": "Edit judge line",
  "workspace.scripts.studio.node.deleteNote": "Delete note",
  "workspace.scripts.studio.node.deleteEvent": "Delete event",
  "workspace.scripts.studio.node.deleteLine": "Delete judge line",
  "workspace.scripts.studio.node.queryLines": "Query judge lines",
  "workspace.scripts.studio.node.queryNotes": "Query notes",
  "workspace.scripts.studio.node.queryEvents": "Query events",
  "workspace.scripts.studio.node.transformNotes": "Edit notes",
  "workspace.scripts.studio.node.transformEvents": "Edit events",
  "workspace.scripts.studio.node.selectOriginal": "Select original objects",
  "workspace.scripts.studio.node.selectChanged": "Select changed objects",
  "workspace.scripts.studio.node.moveNote": "Move note to target line",
  "workspace.scripts.studio.node.moveEvent": "Move event to target line / layer",
  "workspace.scripts.studio.node.cloneNote": "Clone note to target line",
  "workspace.scripts.studio.node.cloneEvent": "Clone event to target line / layer",
  "workspace.scripts.studio.node.selectObjects": "Set selection",
  "workspace.scripts.studio.node.switchLine": "Switch active judge line",
  "workspace.scripts.studio.node.setBpm": "Edit BPM timing",
  "workspace.scripts.studio.node.lineGroup": "Edit judge-line group",
  "workspace.scripts.studio.node.marker": "Edit timeline marker",
  "workspace.scripts.studio.node.shaderEvent": "Edit shader event",
  "workspace.scripts.studio.node.effect": "Edit chart effect",
  "workspace.scripts.studio.template.splitLine.label": "Split Line",
  "workspace.scripts.studio.template.splitLine.description":
    "Move or clone selected notes to a target judge line (or create a new line) while preserving note UUIDs.",
  "workspace.scripts.studio.zoom.reset": "Reset zoom",
  "workspace.scripts.studio.debug.step": "Step",
  "workspace.scripts.studio.debug.continue": "Continue",
  "workspace.scripts.studio.debug.stop": "Stop debugging",
  "workspace.scripts.studio.debug.node": "Node {index}",
  "workspace.scripts.studio.debug.topLevelHint":
    "Breakpoints and stepping currently operate on top-level nodes; a control block runs as one executable unit.",
  "workspace.scripts.studio.debug.status.idle": "Debugger idle",
  "workspace.scripts.studio.debug.status.running": "Running",
  "workspace.scripts.studio.debug.status.paused": "Paused",
  "workspace.scripts.studio.debug.status.completed": "Completed",
  "workspace.scripts.studio.debug.status.failed": "Failed",
  "workspace.scripts.studio.breakpoint.set": "Set breakpoint",
  "workspace.scripts.studio.breakpoint.clear": "Clear breakpoint",
  "workspace.scripts.studio.canvasHint":
    "Use the mouse wheel to zoom and drag the canvas to move it; blocks map to executable script steps.",
  "workspace.scripts.studio.addNode": "Add node",
  "workspace.scripts.studio.deleteNode": "Delete node",
  "workspace.scripts.studio.insertTarget": "Insert into",
  "workspace.scripts.studio.insert.after": "After selected",
  "workspace.scripts.studio.library.actions": "Actions",
  "workspace.scripts.studio.library.searchActions": "Search actions",
  "workspace.scripts.studio.library.noActions": "No matching actions",
  "workspace.scripts.studio.library.category.common": "Common",
  "workspace.scripts.studio.library.category.objects": "Object operations",
  "workspace.scripts.studio.library.category.objects-create": "Create operations",
  "workspace.scripts.studio.library.category.objects-update": "Modify operations",
  "workspace.scripts.studio.library.category.objects-delete": "Delete operations",
  "workspace.scripts.studio.library.category.flow": "Flow",
  "workspace.scripts.studio.library.category.data": "Data",
  "workspace.scripts.studio.library.category.advanced": "Advanced",
  "workspace.scripts.studio.library.category.control": "Control",
  "workspace.scripts.studio.library.myScripts": "My scripts",
  "workspace.scripts.studio.library.back": "Back to scripts",
  "workspace.scripts.studio.library.rename": "Rename script",
  "workspace.scripts.studio.library.newScript": "New script",
  "workspace.scripts.studio.library.newFolder": "New folder",
  "workspace.scripts.studio.library.name": "Name",
  "workspace.scripts.studio.library.folder": "Folder",
  "workspace.scripts.studio.library.delete": "Delete script",
  "workspace.scripts.studio.library.confirmDelete": "Delete “{name}” from the script library?",
  "workspace.scripts.studio.library.storageFailed":
    "Could not save the script library on this device.",
  "workspace.scripts.studio.library.storageDegraded":
    "Persistent browser storage is unavailable; workbench scripts are kept in memory for this session.",
  "workspace.scripts.studio.library.run": "Run script",
  "workspace.scripts.studio.library.runFailed": "Script run failed: {reason}",
  "workspace.scripts.studio.insert.choose": "Select insertion point",
  "workspace.scripts.studio.action.defineList": "Define a number list",
  "workspace.scripts.studio.action.backParameters": "Back to parameters",
  "workspace.scripts.studio.action.conditionFx": "Use a condition formula",
  "workspace.scripts.studio.repeatSuffix": "times",
  "workspace.scripts.studio.forEachPrefix": "For each item in",
  "workspace.scripts.studio.forEachInCollection": "from",
  "workspace.scripts.studio.forEachBinding": "Item variable",
  "workspace.scripts.studio.forEachCollection": "Collection",
  "workspace.scripts.studio.notice.message": "Notice message",
  "workspace.scripts.studio.expression.variable": "Variable",
  "workspace.scripts.studio.expression.binding": "Loop binding",
  "workspace.scripts.studio.expression.bindingUnavailable":
    "Loop binding is unavailable. Make sure the loop source produces an array.",
  "workspace.scripts.studio.expression.forEachSourceInvalid":
    "The loop source is not an array. An array is expected.",
  "workspace.scripts.studio.expression.invalidValue": "Invalid expression",
  "workspace.scripts.studio.expression.clear": "Clear expression",
  "workspace.scripts.studio.expression.remove": "Remove expression",
  "workspace.scripts.studio.expression.removeCurrent": "Remove current item",
  "workspace.scripts.studio.expression.editing": "Editing",
  "workspace.scripts.studio.expression.preview": "Expression preview",
  "workspace.scripts.studio.expression.item": "Expression item",
  "workspace.scripts.studio.expression.path.value": "Value",
  "workspace.scripts.studio.expression.path.operand": "Operand",
  "workspace.scripts.studio.expression.path.left": "Left value",
  "workspace.scripts.studio.expression.path.right": "Right value",
  "workspace.scripts.studio.expression.path.from": "Start value",
  "workspace.scripts.studio.expression.path.to": "End value",
  "workspace.scripts.studio.expression.path.step": "Step",
  "workspace.scripts.studio.expression.path.condition": "Condition",
  "workspace.scripts.studio.expression.path.whenTrue": "True value",
  "workspace.scripts.studio.expression.path.whenFalse": "False value",
  "workspace.scripts.studio.expression.path.aggregateField": "Field",
  "workspace.scripts.studio.expression.path.beatValue": "Beat value",
  "workspace.scripts.studio.expression.path.receiver": "Receiver",
  "workspace.scripts.studio.expression.emptySlot": "Choose a value",
  "workspace.scripts.studio.expression.more": "More",
  "workspace.scripts.studio.expression.arrayItem": "Array item",
  "workspace.scripts.studio.expression.removeArrayItem": "Remove array item",
  "workspace.scripts.studio.expression.addArrayItem": "Add array item",
  "workspace.scripts.studio.variable.name": "Variable name",
  "workspace.scripts.studio.for.variable": "Loop variable",
  "workspace.scripts.studio.for.from": "From",
  "workspace.scripts.studio.for.to": "To",
  "workspace.scripts.studio.for.step": "Step",
  "workspace.scripts.studio.while.condition": "Condition",
  "workspace.scripts.studio.while.limit": "Iteration limit",
  "workspace.scripts.studio.assign.prefix": "Set",
  "workspace.scripts.studio.assign.currentNote": "current note",
  "workspace.scripts.studio.assign.currentEvent": "current event",
  "workspace.scripts.studio.assign.of": "'s",
  "workspace.scripts.studio.assign.propertyTo": "to",
  "workspace.scripts.studio.assign.target": "Write target",
  "workspace.scripts.studio.assign.value": "Write value",
  "workspace.scripts.studio.assign.editTarget": "Edit target",
  "workspace.scripts.studio.assign.editValue": "Write value",
  "workspace.scripts.studio.assign.editorSide": "Assignment edit side",
  "workspace.scripts.studio.assign.chooseField": "Choose a field to modify",
  "workspace.scripts.studio.assign.editableFields": "Editable fields",
  "workspace.scripts.studio.crud.fieldSuffix": "field",
  "workspace.scripts.studio.crud.boundSuffix": "as",
  "workspace.scripts.studio.entity.lines": "judge line",
  "workspace.scripts.studio.entity.notes": "note",
  "workspace.scripts.studio.entity.events": "event",
  "workspace.scripts.studio.entity.metadata": "chart metadata",
  "workspace.scripts.studio.action.create": "Create",
  "workspace.scripts.studio.action.update": "Update",
  "workspace.scripts.studio.action.delete": "Delete",
  "workspace.scripts.studio.editor.addTitle": "Add node",
  "workspace.scripts.studio.editor.editing": "Edit {item}",
  "workspace.scripts.studio.editor.expressionHierarchy": "Expression hierarchy navigation",
  "workspace.scripts.studio.editor.expandComputedValue": "Expand computed value",
  "workspace.scripts.studio.editor.collapseComputedValue": "Collapse computed value",
  "workspace.scripts.studio.editor.ariaLabel": "Script node editor",
  "workspace.scripts.studio.editor.resize": "Resize node editor",
  "workspace.scripts.studio.editor.cancel": "Cancel",
  "workspace.scripts.studio.editor.add": "Add",
  "workspace.scripts.studio.editor.apply": "Apply",
  "workspace.scripts.studio.editor.entity": "Object",
  "workspace.scripts.studio.editor.action": "Action",
  "workspace.scripts.studio.editor.saveAs": "Store as variable",
  "workspace.scripts.studio.editor.createSummary": "Create an object",
  "workspace.scripts.studio.editor.showDetails": "Detailed fields",
  "workspace.scripts.studio.editor.hideDetails": "Hide fields",
  "workspace.scripts.studio.editor.objectVariable": "Object variable",
  "workspace.scripts.studio.editor.noTarget": "No matching UUID in this scope",
  "workspace.scripts.studio.editor.objectType": "Object type",
  "workspace.scripts.studio.editor.eventType": "Event type",
  "workspace.scripts.studio.editor.noteType": "Note type",
  "workspace.scripts.studio.editor.layer": "Event layer",
  "workspace.scripts.studio.editor.startTime": "Start time",
  "workspace.scripts.studio.editor.endTime": "End time",
  "workspace.scripts.studio.editor.positionX": "X position",
  "workspace.scripts.studio.editor.above": "Side",
  "workspace.scripts.studio.editor.isFake": "Fake note",
  "workspace.scripts.studio.editor.speed": "Speed",
  "workspace.scripts.studio.editor.size": "Size",
  "workspace.scripts.studio.editor.yOffset": "Y offset",
  "workspace.scripts.studio.editor.visibleTime": "Visible time",
  "workspace.scripts.studio.editor.alpha": "Opacity",
  "workspace.scripts.studio.editor.color": "Colour",
  "workspace.scripts.studio.editor.easingType": "Easing type",
  "workspace.scripts.studio.editor.easingLeft": "Easing left",
  "workspace.scripts.studio.editor.easingRight": "Easing right",
  "workspace.scripts.studio.editor.bezier": "Bezier curve",
  "workspace.scripts.studio.editor.bezierPoints": "Bezier points",
  "workspace.scripts.studio.editor.linkgroup": "Link group",
  "workspace.scripts.studio.editor.startValue": "Start value",
  "workspace.scripts.studio.editor.endValue": "End value",
  "workspace.scripts.studio.editor.startFromTrack": "Read start from track",
  "workspace.scripts.studio.editor.endValueIsOffset": "Use an end-value offset",
  "workspace.scripts.studio.editor.field": "Field",
  "workspace.scripts.studio.editor.value": "Value",
  "workspace.scripts.studio.editor.handle": "Id handle",
  "workspace.scripts.studio.editor.addField": "Add field",
  "workspace.scripts.studio.editor.removeField": "Remove field",
  "workspace.scripts.studio.editor.selection": "Selection",
  "workspace.scripts.studio.expression.selectChildHint":
    "Select a child item in the preview to edit it",
  "workspace.scripts.studio.expression.nodeType": "Expression type",
  "workspace.scripts.studio.expression.literal-number": "Number",
  "workspace.scripts.studio.expression.literal-beat": "Beat",
  "workspace.scripts.studio.expression.literal-string": "Text",
  "workspace.scripts.studio.expression.literal-boolean": "Boolean",
  "workspace.scripts.studio.expression.numberList": "Number list",
  "workspace.scripts.studio.expression.inlineVariable": "Inline variable",
  "workspace.scripts.studio.expression.beatOffset": "Beat offset",
  "workspace.scripts.studio.expression.unknown": "Expression",
  "workspace.scripts.studio.expression.nodeDescription.member":
    "Read a named property from the receiver.",
  "workspace.scripts.studio.expression.nodeDescription.method": "Call a method on the receiver.",
  "workspace.scripts.studio.expression.nodeDescription.binary":
    "Combine two values with an operator.",
  "workspace.scripts.studio.expression.nodeDescription.unary": "Apply an operator to one value.",
  "workspace.scripts.studio.expression.nodeDescription.conditional":
    "Choose one of two values from a condition.",
  "workspace.scripts.studio.expression.nodeDescription.index":
    "Read one item from an indexed value.",
  "workspace.scripts.studio.expression.nodeDescription.literal":
    "A literal value used by the expression.",
  "workspace.scripts.studio.expression.resultType": "Result type",
  "workspace.scripts.studio.expression.receiver": "Receiver",
  "workspace.scripts.studio.expression.propertyName": "Property",
  "workspace.scripts.studio.expression.editableParts": "Editable parts",
  "workspace.scripts.studio.expression.editablePartCount":
    "This node has {count} editable part(s). Select one in the preview to edit it.",
  "workspace.scripts.studio.expression.memberResult": "Reads the {field} property from {receiver}.",
  "workspace.scripts.studio.expression.noUnary": "No unary operator",
  "workspace.scripts.studio.expression.field": "Property",
  "workspace.scripts.studio.expression.member": "Member",
  "workspace.scripts.studio.expression.class": "Class",
  "workspace.scripts.studio.expression.property": "Property",
  "workspace.scripts.studio.expression.method": "Method",
  "workspace.scripts.studio.expression.memberJoin": "'s ",
  "workspace.scripts.studio.expression.propertySuffix": " field",
  "workspace.scripts.studio.expression.textInput": "Expression text",
  "workspace.scripts.studio.expression.fx": "Open expression editor",
  "workspace.scripts.studio.expression.fxTitle": "Expression editor",
  "workspace.scripts.studio.expression.fxClose": "Close expression editor",
  "workspace.scripts.studio.expression.collectionFx": "Edit collection expression",
  "workspace.scripts.studio.expression.customCollection": "Custom collection",
  "workspace.scripts.studio.expression.references": "Insert a reference",
  "workspace.scripts.studio.expression.conditionInvalid":
    "The condition must return true or false.",
  "workspace.scripts.studio.expression.fxWorkspace":
    "Function workspace (ready for the curve editor)",
  "workspace.scripts.studio.expression.reference": "Member source",
  "workspace.scripts.studio.expression.metadata": "Metadata",
  "workspace.scripts.studio.expression.specificObject": "Specific object",
  "workspace.scripts.studio.expression.objectType": "Object type",
  "workspace.scripts.studio.expression.objectId": "Object UUID",
  "workspace.scripts.studio.expression.invalidObjectId": "Enter a valid object UUID",
  "workspace.scripts.studio.expression.removeNegate": "Remove negation",
  "workspace.scripts.studio.expression.number": "Number",
  "workspace.scripts.studio.expression.beat": "Beat",
  "workspace.scripts.studio.expression.beat.whole": "Beat whole",
  "workspace.scripts.studio.expression.beat.numerator": "Beat numerator",
  "workspace.scripts.studio.expression.beat.denominator": "Beat denominator",
  "workspace.scripts.studio.expression.boolean": "Boolean",
  "workspace.scripts.studio.expression.string": "String",
  "workspace.scripts.studio.expression.parameter": "Script parameter",
  "workspace.scripts.studio.expression.array": "Array",
  "workspace.scripts.studio.expression.index": "Array index",
  "workspace.scripts.studio.expression.operator": "Operator",
  "workspace.scripts.studio.expression.numerator": "Beat numerator",
  "workspace.scripts.studio.expression.value": "Expression value",
  "workspace.scripts.studio.expression.color": "Hex color",
  "workspace.scripts.studio.expression.binary": "Binary operators",
  "workspace.scripts.studio.expression.unary": "Unary operators",
  "workspace.scripts.studio.expression.conditional": "Conditional value",
  "workspace.scripts.studio.expression.aggregate": "Selection aggregate",
  "workspace.scripts.studio.expression.selection": "Selection set",
  "workspace.scripts.studio.expression.constants": "Constants",
  "workspace.scripts.studio.expression.selectionConstant": "selection (selection set)",
  "workspace.scripts.studio.expression.chartConstant": "chart (chart context)",
  "workspace.scripts.studio.expression.valueTypes": "Value types",
  "workspace.scripts.studio.expression.inlineVariables": "Inline variables",
  "workspace.scripts.studio.expression.collections": "Collections",
  "workspace.scripts.studio.expression.chartQuery": "Chart query",
  "workspace.scripts.studio.expression.collectionSource.selection": "Selection set",
  "workspace.scripts.studio.expression.collectionSource.chart": "Whole chart",
  "workspace.scripts.studio.expression.collectionSource": "Collection source",
  "workspace.scripts.studio.expression.collectionObject.lines": "Judge lines",
  "workspace.scripts.studio.expression.collectionObject.notes": "Notes",
  "workspace.scripts.studio.expression.collectionObject.events": "Events",
  "workspace.scripts.studio.expression.collectionObject": "Collection elements",
  "workspace.scripts.studio.expression.collection.allJudgeLines": "All judge lines",
  "workspace.scripts.studio.expression.collection.currentLayer": "Current layer",
  "workspace.scripts.studio.expression.collection.type": "Type",
  "workspace.scripts.studio.expression.method.count": "Size",
  "workspace.scripts.studio.expression.method.aggregate": "Aggregate",
  "workspace.scripts.studio.expression.method.min": "Minimum",
  "workspace.scripts.studio.expression.method.max": "Maximum",
  "workspace.scripts.studio.expression.method.sum": "Sum",
  "workspace.scripts.studio.expression.methods": "Methods",
  "workspace.scripts.studio.expression.method.aggregateOperation": "Aggregate operation",
  "workspace.scripts.studio.expression.method.concat": "Concatenate",
  "workspace.scripts.studio.expression.method.toUpperCase": "Uppercase",
  "workspace.scripts.studio.expression.method.toLowerCase": "Lowercase",
  "workspace.scripts.studio.expression.method.trim": "Trim",
  "workspace.scripts.studio.expression.method.includes": "Includes",
  "workspace.scripts.studio.expression.method.startsWith": "Starts with",
  "workspace.scripts.studio.expression.method.endsWith": "Ends with",
  "workspace.scripts.studio.expression.method.slice": "Slice",
  "workspace.scripts.studio.expression.method.replace": "Replace",
  "workspace.scripts.studio.expression.method.argumentsHint": "Select an argument to edit it",
  "workspace.scripts.studio.expression.unsupportedValue": "This value cannot be edited here",
  "workspace.scripts.studio.scope.error": "Script scope error",
  "workspace.scripts.studio.scope.invalid":
    "This block is outside the scope of its iterator. Move it back before applying changes.",
  "workspace.history.title": "Edit history",
  "workspace.history.emptyTitle": "No edit history yet",
  "workspace.history.empty": "Undo history appears after your first edit.",
  "workspace.history.undo": "Undo history",
  "workspace.history.redo": "Redo branch",
  "workspace.history.affected": "{count} affected objects",
  "workspace.history.revert": "Revert to this step",
  "workspace.history.collaborativeUndo": "Collaborative undo",
  "workspace.history.undoUnavailable": "There is no edit of yours to undo in this room.",
  "workspace.history.undoConflict": "Cannot undo because these paths changed: {paths}",
  "workspace.history.undoRejected": "The undo could not be applied.",
  "workspace.history.redoUnavailable": "Redo is unavailable while editing a room.",
  "workspace.history.codeCell": "Code cell",
  "workspace.history.revertAiOnly": "Roll back this AI edit only",
  "workspace.history.revertAiLabel": "Roll back AI edit: {label}",
  "workspace.history.compensated": "Rolled back",
  "workspace.history.discarded": "Snapshot discarded",
  "workspace.welcome.settings": "Settings",
  "workspace.welcome.more": "More",
  "workspace.welcome.moreMenu": "More actions",
  "workspace.welcome.importRpe": "Import from RPE…",
  "workspace.welcome.importDialog.title": "Import charts",
  "workspace.welcome.importDialog.dropTitle": "Drop a folder or file",
  "workspace.welcome.importDialog.dropFormats":
    "Supports RPE JSON / PEZ, PhiEdit PEC, and Phigros official JSON",
  "workspace.welcome.importDialog.dropActive": "Release to import",
  "workspace.welcome.importDialog.rpe": "Choose RPE folder",
  "workspace.welcome.importDialog.external": "Choose another chart",
  "workspace.welcome.drop.title": "Drop to import",
  "workspace.welcome.drop.imported": "Imported {name}",
  "workspace.welcome.drop.skinDetected": "Detected note skin: {name}",
  "workspace.welcome.drop.openSettings": "Open settings",
  "workspace.welcome.drop.invalidPackage": "The package {name} could not be validated.",
  "workspace.welcome.drop.unsupported": "This drop is not a chart, Extension, or note skin: {name}",
  "workspace.welcome.import.title": "Import chart",
  "workspace.welcome.import.chartTask": "Import chart {name}",
  "workspace.welcome.importing": "Importing {name}…",
  "workspace.welcome.rpe.title": "Migrate from RPE",
  "workspace.welcome.rpe.pickFolder": "Choose an RPE installation folder",
  "workspace.welcome.rpe.chartCount": "{count} chart(s)",
  "workspace.welcome.rpe.settingsFound": "Settings.json",
  "workspace.welcome.rpe.hotkeysFound": "Hotkey.txt",
  "workspace.welcome.rpe.confirmTitle": "Import from RPE?",
  "workspace.welcome.rpe.confirmDescription":
    "This will import {summary} and merge recognized settings and hotkeys into the current configuration.",
  "workspace.welcome.rpe.confirm": "Start import",
  "workspace.welcome.rpe.importing": "Importing {count} chart(s)…",
  "workspace.welcome.rpe.importingChart": "Importing {name}…",
  "workspace.welcome.rpe.done":
    "Imported {charts} chart(s), migrated {settings} setting(s) and {shortcuts} shortcut(s) with {warnings} warning(s).",
  "workspace.welcome.rpe.desktopOnly": "RPE import is available in the desktop application.",
  "workspace.welcome.rpe.notFound":
    "No PhiEdit.exe with a Resources folder, RPE settings, hotkeys, or chart folders were found.",
  "workspace.welcome.pe.title": "Import from PhiEdit",
  "workspace.welcome.pe.pickFolder": "Choose a PhiEditer installation folder",
  "workspace.welcome.pe.desktopOnly": "PhiEdit imports are available in the desktop application.",
  "workspace.welcome.pe.notFound": "No PhiEditer chart folder was found.",
  "workspace.welcome.external.title": "Import official or PhiEdit chart",
  "workspace.welcome.external.importing": "Importing {name}…",
  "workspace.welcome.external.done": "Imported {name} with {warnings} warning(s).",
  "workspace.welcome.external.desktopOnly":
    "Official and PhiEdit imports are available in the desktop application.",
  "workspace.welcome.external.notFound":
    "No Phigros official JSON or PhiEdit PEC chart was found in that file or folder.",
  "workspace.welcome.external.missingChart": "No chart file was found in the package.",
  "workspace.welcome.external.multipleCharts":
    "The package contains several chart files: {names}. Import them one at a time.",
  "workspace.welcome.external.mediaLimit":
    "The chart media exceeds 512 MB; later files were ignored.",
  "workspace.welcome.external.mediaUnreadable": "Could not read media: {name}",
  "workspace.welcome.importReport.title": "Import compatibility report",
  "workspace.welcome.importReport.description":
    "{source}: {count} details differ from the source chart.",
  "workspace.welcome.importReport.action": "View compatibility report",
  "workspace.welcome.importReport.badge": "Compatibility: {count}",
  "workspace.welcome.importReport.badgeHint": "See what this import carried differently",
  "workspace.welcome.importReport.more": "{count} more differences are not shown.",
  "workspace.welcome.importReport.moreGroups": "{count} more chart reports are not shown.",

  "workspace.welcome.library.empty": "No charts here yet",
  "workspace.welcome.library.emptyDescription": "Create or open a chart to find it here.",
  "workspace.welcome.library.unavailable": "The chart library is unavailable",
  "workspace.welcome.library.retry": "Try again",
  "workspace.welcome.library.stale":
    "Showing the last loaded charts. The refresh failed: {message}",
  "workspace.welcome.library.field.charter": "Charter",
  "workspace.welcome.library.field.composer": "Composer",
  "workspace.welcome.library.field.level": "Difficulty",
  "workspace.welcome.library.detail.select": "Select a chart to view details",
  "workspace.welcome.library.open": "Open",
  "workspace.welcome.library.restoreBackup": "Restore from backup…",
  "workspace.welcome.library.export": "Export chart",
  "workspace.welcome.library.rename": "Rename",
  "workspace.welcome.library.delete": "Delete",
  "workspace.welcome.library.cardMenu": "Chart actions",
  "workspace.welcome.library.new": "NEW",
  "workspace.welcome.library.action.new": "New chart",
  "workspace.welcome.library.action.import": "Import a chart",
  "workspace.welcome.library.sort.label": "Sort charts",
  "workspace.welcome.library.sort.updated": "Last modified",
  "workspace.welcome.library.sort.created": "Date created",
  "workspace.welcome.library.sort.name": "Name",
  "workspace.welcome.library.sort.composer": "Composer",
  "workspace.welcome.library.sort.charter": "Charter",
  "workspace.welcome.library.sort.newest": "Newest first",
  "workspace.welcome.library.sort.oldest": "Oldest first",
  "workspace.welcome.library.sort.az": "A > Z",
  "workspace.welcome.library.sort.za": "Z > A",
  "workspace.welcome.library.filter.label": "Filter by group",
  "workspace.welcome.library.filter.empty": "No groups",
  "workspace.welcome.library.view.label": "Chart view",
  "workspace.welcome.library.view.list": "List",
  "workspace.welcome.library.view.grid": "Grid",
  "workspace.welcome.search.placeholder": "Search charts",
  "workspace.welcome.search.empty": "No charts found. Try a different search.",

  "workspace.welcome.menu.label": "Chart menu",

  "workspace.collaboration.title": "Collaboration",
  "workspace.collaboration.defaultName": "Member",
  "workspace.collaboration.createTab": "Create room",
  "workspace.collaboration.joinTab": "Join room",
  "workspace.collaboration.create": "Create room",
  "workspace.collaboration.join": "Request to join",
  "workspace.collaboration.leave": "Leave room",
  "workspace.collaboration.leaveTitle": "Leave this room?",
  "workspace.collaboration.leaveBody":
    "The temporary room chart and its unsaved changes will be deleted from this device. Export the chart first if you need to keep a copy.",
  "workspace.collaboration.leaveConfirm": "Leave room",
  "workspace.collaboration.closeRoom": "Close room",
  "workspace.collaboration.closeRoomTitle": "Close this room?",
  "workspace.collaboration.closeRoomBody":
    "Everyone will be disconnected. The room and every temporary room chart will be deleted from their devices.",
  "workspace.collaboration.closeRoomConfirm": "Close room",
  "workspace.collaboration.roomClosed": "The host closed the room.",
  "workspace.collaboration.displayName": "Display name",
  "workspace.collaboration.color": "Pointer colour",
  "workspace.collaboration.hostMode": "Hosting",
  "workspace.collaboration.hostMode.tunnel": "Cloudflare Tunnel",
  "workspace.collaboration.hostMode.lan": "LAN",
  "workspace.collaboration.lanPort": "LAN port",
  "workspace.collaboration.joinMethod": "Join with",
  "workspace.collaboration.joinMethod.link": "Invitation link",
  "workspace.collaboration.joinMethod.custom": "Custom address",
  "workspace.collaboration.serverAddress": "Server address (IP or domain)",
  "workspace.collaboration.serverAddressPlaceholder": "192.168.1.10 or room.example.com",
  "workspace.collaboration.serverPort": "Server port",
  "workspace.collaboration.serverPortPlaceholder": "e.g. 47831",
  "workspace.collaboration.secureProtocol": "Use secure protocol",
  "workspace.collaboration.serverUrlHint":
    "When hosting on a LAN, this device listens on a collaboration service port. Members on the same LAN can join through the local address. For access across networks, use a VPN, router port forwarding, or a tunnelling service to map this port to an address reachable by other members. Make sure the forwarding supports WebSocket, and have joiners use the mapped address and port. We do not configure NAT, firewalls, or tunnelling services for you.",
  "workspace.collaboration.changePassword": "Change room password",
  "workspace.collaboration.changePasswordHint":
    "Set a new room password. Members already in the room stay connected, but the old invitation link stops working.",
  "workspace.collaboration.changePasswordPlaceholder": "New password",
  "workspace.collaboration.newPassword": "New password",
  "workspace.collaboration.updatePassword": "Update password",
  "workspace.collaboration.showSecret": "Show",
  "workspace.collaboration.hideSecret": "Hide",
  "workspace.collaboration.password": "Room password",
  "workspace.collaboration.invalidServerUrl": "Enter a ws:// or wss:// server address.",
  "workspace.collaboration.hostFailed": "Could not create the room: {detail}",
  "workspace.collaboration.tunnelUnavailable":
    "This build was created without the Cloudflare Tunnel client, so the room is hosted over the local network instead.",
  "workspace.collaboration.assetsRequiredTitle": "Chart assets are incomplete",
  "workspace.collaboration.assetsRequiredBody":
    "Add the chart's audio and images before creating a room: {names}",
  "workspace.collaboration.sessionBusyTitle": "This device is already in a room",
  "workspace.collaboration.sessionBusyBody":
    "One backend can host or join only one room at a time. Leave the room in the other window, or close it, then try again.",
  "workspace.collaboration.sessionClaimFailed":
    "Could not verify the room session. Close other Redux windows and try again.",
  "workspace.collaboration.startingRoom": "Starting room…",
  "workspace.collaboration.joinInviteTitle": "Join this room?",
  "workspace.collaboration.joinInviteMembers": "People in this room",
  "workspace.collaboration.joinInviteCapacity": "{count} of {max} members",
  "workspace.collaboration.joinInviteOnline": "Online",
  "workspace.collaboration.joinInviteOffline": "Offline",
  "workspace.collaboration.joinInviteNoMembers": "No members are currently visible.",
  "workspace.collaboration.joinInviteMembersUnavailable":
    "The room could not be previewed. You can still try joining with this invitation.",
  "workspace.collaboration.joinInviteConfirm": "Join room",
  "workspace.collaboration.joinInviteCancel": "Not now",
  "workspace.collaboration.members": "Members",
  "workspace.collaboration.pending": "Waiting for approval",
  "workspace.collaboration.you": "you",
  "workspace.collaboration.role.host": "Host",
  "workspace.collaboration.role.editor": "Editor",
  "workspace.collaboration.role.viewer": "Read only",
  "workspace.collaboration.roleLabel": "Access for {name}",
  "workspace.collaboration.kick": "Dismiss member",
  "workspace.collaboration.kickTitle": "Dismiss this member?",
  "workspace.collaboration.kickBody": "Ask {name} to leave the room?",
  "workspace.collaboration.kickConfirm": "Dismiss",
  "workspace.collaboration.maxMembers": "Maximum members",
  "workspace.collaboration.maxMembersBelowTitle": "Limit below the current member count?",
  "workspace.collaboration.maxMembersBelowBody":
    "You are setting the limit below the current member count. This will not remove members who already joined, but other members will not be able to join. Change the limit anyway?",
  "workspace.collaboration.maxMembersBelowConfirm": "Change limit",
  "workspace.collaboration.approveEditor": "Allow editing",
  "workspace.collaboration.approveViewer": "Allow viewing",
  "workspace.collaboration.reject": "Decline",
  "workspace.collaboration.copyInviteLink": "Copy invite link",
  "workspace.collaboration.inviteLink": "Invite link",
  "workspace.collaboration.inviteLinkPlaceholder": "rperedux://join?...",
  "workspace.collaboration.inviteLinkCopied": "Invite link copied.",
  "workspace.collaboration.invalidInviteLink": "This invitation link is invalid.",
  "workspace.collaboration.invalidRoomDetails": "Enter the server address and room password.",
  "workspace.collaboration.autoApproveEditor": "Allow new members to edit",
  "workspace.collaboration.copyFailed": "The invite link could not be copied.",
  "workspace.collaboration.e2eOverwrite":
    "Encrypted rooms apply changes in revision order. A concurrent edit replaced a field in this document; a recovery copy is kept.",
  "workspace.collaboration.recovery": "Recovery copy",
  "workspace.collaboration.recoveryHint":
    "A rejected local edit is kept for this room session only. Download it before discarding it.",
  "workspace.collaboration.reapplyMine": "Reapply my version",
  "workspace.collaboration.resumeTitle": "Resume the collaboration room?",
  "workspace.collaboration.resumeBody":
    "The last hosted room is still available on this device. Resuming restores its authoritative chart and replaces the current document.",
  "workspace.collaboration.resumeAction": "Resume room",
  "workspace.collaboration.resumeGuestTitle": "Rejoin the collaboration room?",
  "workspace.collaboration.resumeGuestBody":
    "Your last joined room is still available. Rejoining restores the room chart and its assets.",
  "workspace.collaboration.lockDeniedRetry":
    "The room could not reserve this edit. Retry when the other member releases it.",
  "workspace.collaboration.rebaseLabel": "Reapply: {label}",
  "workspace.collaboration.unsent": "Unsent changes",
  "workspace.collaboration.unsentHint":
    "The room did not accept these edits. Retry them, reapply them over the current room chart, or discard them.",
  "workspace.collaboration.unsentRetry": "Retry",
  "workspace.collaboration.unsentRebase": "Reapply",
  "workspace.collaboration.unsentDiscard": "Discard",
  "workspace.collaboration.downloadRecovery": "Download copy",
  "workspace.collaboration.clearRecovery": "Discard copy",
  "workspace.collaboration.invalidSnapshot": "The room snapshot is invalid: {detail}",
  "workspace.collaboration.roomChartSaveBlocked":
    "Room charts are not saved to the local library and are deleted when you leave. Export the chart to keep a copy.",
  "workspace.collaboration.joined": "Joined the collaboration room.",
  "workspace.collaboration.memberLeft": "{name} left the room.",
  "workspace.collaboration.waitingApproval":
    "Connected. Waiting for the host to approve this device…",
  "workspace.collaboration.reconnecting": "Connection lost. Reconnecting…",
  "workspace.collaboration.reconnected": "Reconnected to the collaboration room.",
  "workspace.collaboration.connectionLost": "The collaboration connection was lost.",
  "workspace.collaboration.connectionFailed": "Could not connect to the collaboration server.",
  "workspace.collaboration.versionMismatch":
    "Both devices must run the same RPE Redux version to join this room.",
  "workspace.collaboration.versionNewerThanHost":
    "Your RPE Redux version is newer than the host's. Ask the host to update RPE Redux, or use the host's version to join.",
  "workspace.collaboration.versionOlderThanHost":
    "Your RPE Redux version is older than the host's. Update RPE Redux to join this room.",
  "workspace.collaboration.hostMustClose":
    "The host cannot leave the room. Close the room instead.",
  "workspace.collaboration.roomLimit":
    "This device has reached its collaboration room limit. Close an old room and try again.",
  "workspace.collaboration.roomFull": "This room is full.",
  "workspace.collaboration.removed": "You were dismissed from the room.",
  "workspace.collaboration.left": "Left the room. The temporary room chart was deleted.",
  "workspace.collaboration.connectionTimeout":
    "Timed out connecting to the collaboration server. Check the address and network.",
  "workspace.collaboration.handshakeTimeout":
    "The collaboration server accepted the connection but did not answer in time. Try again.",
  "workspace.collaboration.connectionClosed":
    "The collaboration connection closed before the room was ready.",
  "workspace.collaboration.heartbeatTimeout":
    "The collaboration connection stopped answering. Reconnecting…",
  "workspace.collaboration.statusLabel": "Status",
  "workspace.collaboration.joiningRoom": "Joining room…",
  "workspace.collaboration.remoteSnapshot": "Room snapshot",
  "workspace.collaboration.applyFailed": "The room change could not be applied.",
  "workspace.collaboration.conflictNotice":
    "Another member changed the same content. The current room revision was requested.",
  "workspace.collaboration.invalidRemoteChange":
    "A remote change produced an invalid chart. The current room revision was requested.",
  "workspace.collaboration.roleChanged": "Your room access is now {role}.",
  "workspace.collaboration.roleChangedReason": "Your room access is now {role}: {reason}",
  "workspace.collaboration.replaceDirtyTitle": "Join the room and replace this document?",
  "workspace.collaboration.replaceDirtyBody":
    "This chart has unsaved changes. It is written to the local recovery store before the temporary room chart replaces this document. The room chart is never saved to the local library and is deleted when you leave the room.",
  "workspace.collaboration.recoveryWriteFailed":
    "The local recovery copy could not be saved, so the room was not joined. Save or export this chart, then try again.",
  "workspace.collaboration.continue": "Continue",
  "workspace.collaboration.status.idle": "Not connected",
  "workspace.collaboration.status.connecting": "Connecting",
  "workspace.collaboration.status.waiting": "Waiting for host approval",
  "workspace.collaboration.status.connected": "Connected",
  "workspace.collaboration.status.reconnecting": "Reconnecting",
  "workspace.collaboration.status.offline": "Offline",
  "workspace.collaboration.status.error": "Connection error",
  "workspace.collaboration.queued": "{count} change(s) waiting for confirmation",
  "workspace.collaboration.location.none": "No active location",
  "workspace.collaboration.location.global": "Global, {section}",
  "workspace.collaboration.location.edit": "Edit, beat {beat}",
  "workspace.collaboration.location.design": "Design",
  "workspace.collaboration.assets": "Resources",
  "workspace.collaboration.assetSyncing": "Syncing",
  "workspace.collaboration.locks": "Edit locks",
  "workspace.collaboration.locked": "{owners} is editing {objects}. Wait or ask them to finish.",
  "workspace.collaboration.lockedUntil":
    "{owners} is editing {objects}. The earliest lock releases in about {seconds}s.",
  "workspace.collaboration.lockReleases": "releases in {seconds}s",
  "workspace.collaboration.lockExpired": "released",
  "workspace.collaboration.lockObject.chart": "the chart",
  "workspace.collaboration.lockObject.line": "line {name}",
  "workspace.collaboration.lockObject.note": "note {name}",
  "workspace.collaboration.lockTimeout":
    "The room did not answer the edit-lock request. Your change was not sent; try again when the connection settles.",
  "workspace.collaboration.queueFull":
    "Too many changes are waiting to be sent. Save the chart, then reconnect before trying again.",
  "workspace.collaboration.someone": "Another member",
  "workspace.collaboration.assetUploadFailed":
    "Chart resources could not be uploaded. The edit was kept local; check the connection and try again.",

  "guide.title": "Complete onboarding guide",
  "guide.navigation": "Guide topics",
  "guide.search.label": "Search help",
  "guide.search.placeholder": "Search help topics",
  "guide.search.empty": "No help topic matches this search.",
  "guide.category.workflow": "Workflow",
  "guide.category.editing": "Editing",
  "guide.category.tools": "Tools",
  "guide.category.collaboration": "AI & collaboration",
  "guide.category.app": "Application",
  "guide.category.extensions": "Extensions",
  "guide.sectionCount": "{current} / {total}",
  "guide.section.overview.title": "Start here",
  "guide.section.overview.summary":
    "RPE Redux is organised around one loop: prepare a chart, place content on the timeline, shape it in the stage, then check and export the result.",
  "guide.section.overview.tip1":
    "The home screen manages chart files and the library; the editor window owns one open chart at a time.",
  "guide.section.overview.tip2":
    "The toolbar controls what is visible and how time is divided. The timeline is for precise selection; the stage is for visual placement.",
  "guide.section.overview.tip3":
    "Most editing is reversible. Use Ctrl+Z, the History panel, and Chart issues before exporting.",
  "guide.section.inspector.title": "Inspector basics",
  "guide.section.inspector.summary":
    "The Inspector is the context-sensitive property surface on the right. It changes with the selected note, event, line, or tool.",
  "guide.section.inspector.tip1":
    "When nothing is selected, use the panel tiles to open metadata, timing, lines, assets, history, and other workflows.",
  "guide.section.inspector.tip2":
    "When a pane is open, the title-bar question mark jumps to that pane's guide section; the X closes it and returns focus to the editor.",
  "guide.section.inspector.tip3":
    "Fields commit through the owning feature. Invalid values stay visible with an explanation instead of silently changing the chart.",
  "guide.section.inspector.tip4":
    "The Inspector and the sidebar are two views of the same registered destinations, so a panel opened from either place behaves the same.",
  "guide.section.home.title": "Home and chart library",
  "guide.section.home.summary":
    "Create a blank chart, import an existing RPE chart, reopen recent work, and manage the local library from the home screen.",
  "guide.section.home.tip1":
    "New chart creates a blank document. Import accepts an RPE folder or another supported chart file, and the home screen also accepts dropped files.",
  "guide.section.home.tip2":
    "Open a library card to continue editing; the library keeps the chart identity while the editor owns unsaved changes.",
  "guide.section.home.tip3":
    "Save often. Export is for a finished chart or a hand-off copy; it is separate from saving the working document.",
  "guide.section.toolbar.title": "Toolbar and transport",
  "guide.section.toolbar.summary":
    "The first row controls playback and the current editing context. The second row controls visible regions and the stage camera.",
  "guide.section.toolbar.tip1":
    "Choose the judge line, beat division, and playback rate before placing notes. The line field accepts a line number, range, or union.",
  "guide.section.toolbar.tip2":
    "Use the Notes, Events, and Preview buttons to give each canvas enough room for the task at hand.",
  "guide.section.toolbar.tip3":
    "Grid count changes the horizontal lane subdivision; preview ratio changes the rendered preview frame.",
  "guide.section.toolbar.tip4":
    "Free camera enables zoom and pan in the stage. Center returns to the useful framing; Reset restores the default view.",
  "guide.section.timeline.title": "Timeline",
  "guide.section.timeline.summary":
    "The timeline is the precise editing surface for notes and events. Its ruler, playhead, selection, and context menu work together.",
  "guide.section.timeline.tip1":
    "Move the pointer over the notes canvas to read beat and lane, then click to select or use the note shortcuts to place content.",
  "guide.section.timeline.tip2":
    "Use the event canvas for judge-line changes and drag across a range when an operation should affect multiple objects.",
  "guide.section.timeline.tip3":
    "The playhead and transport share the same chart time. Markers and jump actions are useful when checking a long chart.",
  "guide.section.timeline.tip4":
    "Right-click a timeline object for context actions. Ctrl+C/V, Delete, and Ctrl+Z follow the same selection model.",
  "guide.section.stage.title": "Stage and preview",
  "guide.section.stage.summary":
    "The stage shows how the chart will look and gives direct manipulation tools for judge lines, curve workflows, sampling, and preview overlays.",
  "guide.section.stage.tip1":
    "Toggle the preview region when you need to compare the authored chart with the live game-like result.",
  "guide.section.stage.tip2":
    "Drag judge-line handles and use the line information overlay to confirm which line is active.",
  "guide.section.stage.tip3":
    "Sampling tools expose start/end anchors and easing. Hold Shift while dragging to temporarily hide guide lines.",
  "guide.section.stage.tip4":
    "The stage is also where curve previews, batch controls, audio analysis, and Extension overlays appear.",
  "guide.section.metadata.title": "Chart information",
  "guide.section.metadata.summary":
    "Chart information is the first Inspector destination for a document: identity, authoring metadata, difficulty, timing, and media references.",
  "guide.section.metadata.tip1":
    "Fill in title, composer, charter, difficulty, and timing early so exports and library cards remain recognisable.",
  "guide.section.metadata.tip2":
    "Changing metadata is a normal chart edit and is saved with the document; it does not alter note timing by itself.",
  "guide.section.metadata.tip3":
    "When a chart comes from another format, use this panel to verify the imported values before editing content.",
  "guide.section.notes.title": "Note editing",
  "guide.section.notes.summary":
    "The Note editing panel exposes the properties of the selected note while the timeline and stage show the same selection visually.",
  "guide.section.notes.tip1":
    "Select a note first, then edit beat, lane position, type, size, color, and other fields in one place.",
  "guide.section.notes.tip2":
    "Tap, Drag, Flick, and Hold have different required fields. Hold uses a start and end time; Esc cancels an unfinished placement.",
  "guide.section.notes.tip3":
    "Use the timeline for exact beat placement and the stage for spatial intuition. Undo covers both changes.",
  "guide.section.notes.tip4":
    "Multi-edit applies one property change to a selection; check the preview before committing a broad change.",
  "guide.section.events.title": "Event editing",
  "guide.section.events.summary":
    "Events animate judge-line properties and visual effects over a beat range. The Inspector edits the selected event and its easing.",
  "guide.section.events.tip1":
    "Set the start and end beat before tuning values. A range must remain ordered and inside the chart's usable timeline.",
  "guide.section.events.tip2":
    "Choose an easing preset or edit the curve when the change needs a custom acceleration profile.",
  "guide.section.events.tip3":
    "Shader events expose parameters in their own sections. Keep the global flag and event order intentional when layering effects.",
  "guide.section.lines.title": "Judge lines and multi-line editing",
  "guide.section.lines.summary":
    "Judge lines own the playfield geometry and their events. The Lines drawer edits one line; Multi-line editing compares several lines together.",
  "guide.section.lines.tip1":
    "Use the line picker in the toolbar to jump to a line. The Inspector line form is the source of truth for its properties.",
  "guide.section.lines.tip2":
    "Multi-line editing is useful for applying a shared expression or comparing values without leaving the current document.",
  "guide.section.lines.tip3":
    "Keep line order and parent relationships clear; a visual change can affect every note attached to that line.",
  "guide.section.timing.title": "Timing and BPM",
  "guide.section.timing.summary":
    "Timing points define the beat-to-time conversion used by the timeline, playback, and exported chart.",
  "guide.section.timing.tip1":
    "Create or select a timing point in the left list, then edit BPM and offset in the properties column.",
  "guide.section.timing.tip2":
    "Use auto timing detection as a starting point, then listen and verify against the actual audio before placing dense patterns.",
  "guide.section.timing.tip3":
    "A timing change moves the interpretation of beats, not the authored beat numbers. Save a checkpoint before making a large change.",
  "guide.section.assets.title": "Asset library",
  "guide.section.assets.summary":
    "The Assets drawer keeps chart images, audio, skins, and other resources organised and exposes properties for the selected asset.",
  "guide.section.assets.tip1":
    "Use the list column to select an asset and the properties column to inspect its role, path, or chart reference.",
  "guide.section.assets.tip2":
    "Prefer stable chart-local resources when sharing or exporting so another machine can resolve the same files.",
  "guide.section.assets.tip3":
    "If an imported resource looks wrong, check the asset entry before changing note or line data.",
  "guide.section.curve.title": "Curve notes",
  "guide.section.curve.summary":
    "Curve notes turn a start/end selection into a shaped note sequence. The Curve notes panel owns the generation settings.",
  "guide.section.curve.tip1":
    "Choose the curve endpoints in the timeline or stage, then open Curve notes to set density, path, and direction.",
  "guide.section.curve.tip2":
    "Preview the generated sequence before committing. Generated notes remain ordinary editable notes afterwards.",
  "guide.section.curve.tip3":
    "Use the curve trajectory panel when you need to inspect or refine the path independently from note generation.",
  "guide.section.trajectory.title": "Curve trajectory",
  "guide.section.trajectory.summary":
    "Trajectory tools describe the path between curve endpoints and help you preview how a curve will travel through the stage.",
  "guide.section.trajectory.tip1":
    "Pick a start and end note in the requested order so the trajectory has an unambiguous range.",
  "guide.section.trajectory.tip2":
    "Use the preview to catch a path that leaves the intended lane or crosses an unexpected judge-line region.",
  "guide.section.trajectory.tip3":
    "When the trajectory looks right, return to Curve notes to generate or adjust the actual note sequence.",
  "guide.section.history.title": "History and undo",
  "guide.section.history.summary":
    "History shows the editor's reversible changes and lets you inspect or revert a meaningful edit without losing the rest of the document.",
  "guide.section.history.tip1":
    "Ctrl+Z and Ctrl+Y are the fastest path for local edits; the History panel is better when you need to identify a specific change.",
  "guide.section.history.tip2":
    "Reverting an older entry creates a new state rather than silently rewriting the document's past.",
  "guide.section.history.tip3":
    "In collaboration, remote changes and local undo permissions are kept distinct so one member cannot erase another member's work accidentally.",
  "guide.section.issues.title": "Chart issues",
  "guide.section.issues.summary":
    "Chart issues collects suspicious overlaps and invalid combinations and lets you locate the affected objects in the editor.",
  "guide.section.issues.tip1":
    "Open an issue row to jump to its objects, then correct the source note or event instead of hiding the warning.",
  "guide.section.issues.tip2":
    "Run the issue check after bulk edits, curve generation, or timing changes.",
  "guide.section.issues.tip3":
    "An empty panel means the current chart has no issues of the kinds the checker knows about; it is not a substitute for visual review.",
  "guide.section.multiEdit.title": "Multi editing",
  "guide.section.multiEdit.summary":
    "Multi editing applies one property change to several selected notes or events while keeping a preview of the pending result.",
  "guide.section.multiEdit.tip1":
    "Marquee-select several objects on the timeline, or extend a selection with the platform selection modifiers before opening the panel.",
  "guide.section.multiEdit.tip2":
    "Only fields shared by the selection are offered. A mixed value is shown as mixed until you choose a replacement.",
  "guide.section.multiEdit.tip3":
    "Review the preview and apply once; the whole batch becomes one undoable history entry.",
  "guide.section.audio.title": "Audio, waveform, and spectrum",
  "guide.section.audio.summary":
    "Audio surfaces help align the chart with the song and inspect transients without changing chart objects by themselves.",
  "guide.section.audio.tip1":
    "The waveform and spectrum follow the current chart audio and time range; use them to spot attacks and quiet sections.",
  "guide.section.audio.tip2":
    "Audio analysis is visual reference. Confirm a beat against playback and timing points before committing dense note patterns.",
  "guide.section.audio.tip3":
    "If the audio looks wrong, check the chart metadata and Assets panel first; changing a note will not repair a missing resource.",
  "guide.section.scripts.title": "Extensions and scripts",
  "guide.section.scripts.summary":
    "The Scripts panel runs installed Extension actions and exposes the parameters those actions declare.",
  "guide.section.scripts.tip1":
    "Read an Extension's description and requested capabilities before running it on a chart.",
  "guide.section.scripts.tip2":
    "Parameter forms validate at the boundary. If an action fails, the chart remains unchanged unless the action reports a committed edit.",
  "guide.section.scripts.tip3":
    "Use settings to manage Extensions and permissions; the panel is the execution surface, not the package manager.",
  "guide.section.ai.title": "AI activity",
  "guide.section.ai.summary":
    "AI activity shows requests sent through the local code-cell bridge and makes the editor-side audit trail visible.",
  "guide.section.ai.tip1":
    "The panel is available only when the related AI access setting is enabled and a client has made a request.",
  "guide.section.ai.tip2":
    "Review the requested operation and result before trusting a broad edit. The bridge still follows the editor's transaction rules.",
  "guide.section.ai.tip3":
    "AI activity is session-oriented. Save the chart if a generated change is worth keeping; do not treat the activity list as durable history.",
  "guide.section.collaboration.title": "Collaboration",
  "guide.section.collaboration.summary":
    "Collaboration connects multiple editors to one room with presence, edit locks, invitations, and asset synchronisation.",
  "guide.section.collaboration.tip1":
    "Create a room or join an invitation from the Collaboration panel, then verify the member list and role before editing.",
  "guide.section.collaboration.tip2":
    "Edit locks protect objects while another member is changing them. Wait for the lock to clear instead of retrying a rejected edit repeatedly.",
  "guide.section.collaboration.tip3":
    "Room links, passwords, and uploaded media are shared-room credentials. Leave the room when the session is finished.",
  "guide.section.recording.title": "Recording and export",
  "guide.section.recording.summary":
    "Recording captures the stage for review or presentation. Export creates a chart hand-off while the working document remains editable.",
  "guide.section.recording.tip1":
    "Set the visible regions, preview ratio, and camera framing before recording so the output matches the intended composition.",
  "guide.section.recording.tip2":
    "Use the playback controls to choose the exact range and verify audio or visual overlays before starting a capture.",
  "guide.section.recording.tip3":
    "Treat the recorded video and exported chart as outputs; continue saving the source chart as the canonical editable file.",
  "guide.section.document.title": "Save, export, and recovery",
  "guide.section.document.summary":
    "The document commands distinguish the editable working chart from exported packages, backups, and recovery snapshots.",
  "guide.section.document.tip1":
    "Save writes the current chart to its working project. Save As creates a new destination without changing the authored content.",
  "guide.section.document.tip2":
    "Export creates a hand-off package in a supported chart format; verify metadata, timing, assets, and issues before sharing it.",
  "guide.section.document.tip3":
    "If the app or service recovers a draft, compare it with the last saved project before replacing a known-good file.",
  "guide.section.settings.title": "Settings and appearance",
  "guide.section.settings.summary":
    "Settings control application behavior, editor density, keyboard bindings, audio, Extensions, language, themes, and help entry points.",
  "guide.section.settings.tip1":
    "Use Settings search to find a preference quickly; descriptions explain whether a value affects the home screen, editor, or runtime.",
  "guide.section.settings.tip2":
    "The Shortcuts page changes command bindings without changing the command itself. Restore defaults when a migration leaves an unfamiliar key.",
  "guide.section.settings.tip3":
    "Appearance and language changes are live. The Help page contains this guide, release notes, and product information.",
  "guide.section.shortcuts.title": "Keyboard workflow",
  "guide.section.shortcuts.summary":
    "Keyboard shortcuts keep precise editing fast, while every toolbar action remains available from menus and visible controls.",
  "guide.section.shortcuts.tip1":
    "Q/W/E/R place Tap, Drag, Flick, and Hold notes when the notes canvas is active. Esc cancels an unfinished operation.",
  "guide.section.shortcuts.tip2":
    "Ctrl+Z/Y undo and redo; Ctrl+C/V and Delete follow the current selection. Use the shortcut settings page to rebind commands.",
  "guide.section.shortcuts.tip3":
    "Arrow keys move through the interactive tutorial steps; shortcut settings let you change the rest of the keyboard workflow.",

  "tutorial.metadata.identity.title": "Fill in chart identity",
  "tutorial.metadata.identity.body":
    "Start with the title, composer, charter, and difficulty. These values appear in the library, exports, and collaboration details; changing them does not rewrite notes.",
  "tutorial.metadata.timing.title": "Complete the production credits",
  "tutorial.metadata.timing.body":
    "Fill in the composer, charter, illustrator, and difficulty. These values appear in the library, exports, and collaboration details; changing them does not rewrite notes.",
  "tutorial.metadata.resources.title": "Check media references",
  "tutorial.metadata.resources.body":
    "Confirm that the song and background files belong to this chart. Recheck paths and the preview after importing or moving a file instead of mistaking a missing resource for a note or line issue.",

  "tutorial.timing.open.title": "Understand the timing workspace",
  "tutorial.timing.open.body":
    "The left side lists timing points and the right side edits the selected point. Timing points are chart data: they define how beats become real time.",
  "tutorial.timing.select.title": "Select a timing point",
  "tutorial.timing.select.body":
    "Select a row to move the playhead to its beat. The offset row applies to the whole chart's audio alignment; it is not a property of one timing point.",
  "tutorial.timing.edit.title": "Edit BPM and start beat",
  "tutorial.timing.edit.body":
    "Change the start beat and BPM in the properties column; the value commits when the field loses focus. New points use the playhead and nearby tempo, so verify the result before adding dense notes.",
  "tutorial.timing.verify.title": "Verify against the audio",
  "tutorial.timing.verify.body":
    "Automatic timing detection is only a starting point. Play the audio and compare the timeline and stage at several clear attacks before trusting a dense pattern.",
  "tutorial.lines.choose.title": "Choose a judge line",
  "tutorial.lines.choose.body":
    "The tree lists judge lines and groups. Select a line to open its properties; selecting a group shows group actions instead of pretending the group is one line.",
  "tutorial.lines.edit.title": "Edit line properties",
  "tutorial.lines.edit.body":
    "Edit the name, anchors, z-order, mask, texture, and Hold hit-effect rate in the properties face. These are chart values and can affect every note and event attached to the line.",
  "tutorial.lines.organize.title": "Organise groups and parents",
  "tutorial.lines.organize.body":
    "Use groups for structure and parent relationships for inherited motion. A multi-selection exposes only safe shared fields; mixed values are written only after you choose a replacement.",
  "tutorial.lines.check.title": "Check the stage",
  "tutorial.lines.check.body":
    "After a line edit, inspect position, masking, and texture on the stage, then play a short range to ensure notes still land in the intended area. Keep a history checkpoint before broad edits.",
  "tutorial.assets.browse.title": "Browse the asset library",
  "tutorial.assets.browse.body":
    "The list contains this chart's asset entries and the properties face edits the selected entry. The library manages file references; it does not rewrite notes or judge lines for you.",
  "tutorial.assets.inspect.title": "Inspect an asset entry",
  "tutorial.assets.inspect.body":
    "Select an entry and inspect its type, path, and chart references. Audio, backgrounds, and textures have different roles, so do not infer usage from the filename alone.",
  "tutorial.assets.import.title": "Import with stable paths",
  "tutorial.assets.import.body":
    "Use the library import action and prefer stable chart-local relative resources. Before sharing or exporting, confirm that another machine can resolve the same files.",
  "tutorial.assets.verify.title": "Verify the real reference",
  "tutorial.assets.verify.body":
    "After importing, check chart information and the stage to confirm that the audio, cover, or texture is actually used. Fix the asset entry and path before changing chart data.",

  "onboarding.title": "Quick-start guide",
  "onboarding.kicker": "Quick start",
  "onboarding.progress": "{current} / {total}",
  "onboarding.choice.title": "How should we introduce the editor?",
  "onboarding.choice.note":
    "You can replay this walkthrough later from Settings > Help > Show the onboarding guide.",
  "onboarding.choice.rpe.title": "I already use RPE",
  "onboarding.choice.rpe.description":
    "Import an existing chart, then learn where this editor differs from RPE.",
  "onboarding.choice.new.title": "I have never charted before",
  "onboarding.choice.new.description":
    "Create a chart and learn the basic workflow: metadata, the sidebar, views, notes, and parameters.",
  "onboarding.choice.none.title": "No guide",
  "onboarding.choice.none.description": "Go straight to the home screen.",
  "onboarding.start.rpe.title": "Import your RPE chart",
  "onboarding.start.rpe.body":
    "Choose Import from the highlighted More menu at any time. The dialog accepts an RPE folder or another supported chart file, and the home screen also accepts dropped folders and files. Imported charts land in the library; open one and the guide continues automatically.",
  "onboarding.start.new.title": "Create a new chart",
  "onboarding.start.new.body":
    "Click the highlighted New chart button. The guide continues automatically after the blank chart opens.",
  "onboarding.metadata.title": "Fill in the chart metadata",
  "onboarding.metadata.body":
    "Click the highlighted input and fill in the title, composer, charter, and difficulty. Every field can be changed later.",
  "onboarding.sidebar.title": "The right sidebar",
  "onboarding.sidebar.body":
    "Click an icon to widen the rail and open its destination. Each entry owns one workflow.",
  "onboarding.sidebar.history": "Undo history and the list of edits.",
  "onboarding.sidebar.multiLine": "Edit several judge lines side by side.",
  "onboarding.sidebar.curve": "Draw and edit curve notes.",
  "onboarding.sidebar.trajectory": "Curve trajectory tools and preview.",
  "onboarding.sidebar.scripts": "Run Extension scripts and actions.",
  "onboarding.sidebar.codeCell": "Inspect the requests AI clients sent to the editor.",
  "onboarding.sidebar.collaboration": "Collaboration room and member controls.",
  "onboarding.sidebar.recording": "Recording and export controls.",
  "onboarding.sidebar.generic": "Open this page.",
  "onboarding.view.title": "Switch the view",
  "onboarding.view.body":
    "The second toolbar row shows or hides the note area, the event area, and the live preview. Use it when the canvas feels crowded.",
  "onboarding.camera.title": "Free camera",
  "onboarding.camera.body":
    "Turn on Free camera from the second toolbar row. Wheel to zoom, drag to pan, Center re-centers, and Reset restores the default view.",
  "onboarding.notes.title": "Place notes",
  "onboarding.notes.newBody":
    "Move over the note area to choose beat and lane. Q/W/E/R place Tap/Drag/Flick/Hold; Hold needs two clicks, Esc cancels.",
  "onboarding.notes.rpeBody":
    "Move to the target beat and lane, then press Q/W/E/R for Tap/Drag/Flick/Hold. Hold needs two clicks; Esc cancels.",
  "onboarding.parameters.title": "Edit note parameters",
  "onboarding.parameters.body":
    "Select a note on the timeline, then adjust its beat, position, type, and other fields in the inspector on the right. Undo with Ctrl+Z.",
  "onboarding.finish.title": "You're ready",
  "onboarding.finish.body":
    "Create or import a chart from the home screen. Replay this guide whenever you need it from Settings > Help.",
  "onboarding.action.previous": "Back",
  "onboarding.action.next": "Next",
  "onboarding.action.skip": "Skip guide",
  "onboarding.action.finish": "Start editing",
} as const;
