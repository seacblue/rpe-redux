# RPE Redux

RPE Redux manages Projects that contain chart Documents and the editor state associated with the currently opened Document. A Project is the document list; a Document is one file and its live editing handle.

## Language

**Project**: The application-level collection and file list that indexes Documents. It groups and locates Documents but is not one chart file itself. _Avoid_: project file, stored project

**Document**: A chart artifact that may be stored in the local document catalog, opened in the editor, modified through transactions, and saved with its resources and revisions. _Avoid_: project file

**Document handle**: The live interface for one Document, including its state, chart reads, transaction writes, resources, and revisions. _Avoid_: Project handle

**Document session**: The editor state in which a Document is currently mounted, including its path, format, dirty flag, and fingerprint. _Avoid_: Active project

## Script authoring

**Script**: A standalone executable unit independent of Extensions. Each user script owns one folder under `user-data/scripts/<id>/` with `script.json` and an optional whole-script source file; shipped scripts live in `src/assets/scripts/<id>/`. Registration automatically creates the script's own shortcut command under the scripts category. _Avoid_: Extension script, plugin script

**Whole script**: The complete behavior run by a script shortcut. Steps are the authored operations of that one program; there is no separate "external script" or "external code block" execution class. _Avoid_: external code, Step script versus code script

**Visual Step**: A structured, displayable script operation authored in the flow editor. It belongs to the whole script program and never needs a conversion into a separate external-script form. _Avoid_: visualized JavaScript, generated code block

**Main Flow**: The sole execution entry of one registered script in the current script contract. It is the red executable flow; a script does not currently have a separate `initial` lifecycle entry. _Avoid_: run phase, initial flow

**Procedure**: A named yellow subflow inside the Main Flow model that runs only when entered by a `goto` step. It is a callable unit, not a second script entrypoint or initialization hook. _Avoid_: initial block, secondary entrypoint
