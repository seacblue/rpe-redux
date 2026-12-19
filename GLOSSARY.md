# RPE Redux

RPE Redux manages Projects that contain chart Documents and the editor state associated with the currently opened Document. A Project is the document list; a Document is one file and its live editing handle.

## Language

**Project**: The application-level collection and file list that indexes Documents. It groups and locates Documents but is not one chart file itself. _Avoid_: project file, stored project

**Document**: A chart artifact that may be stored in the local document catalog, opened in the editor, modified through transactions, and saved with its resources and revisions. _Avoid_: project file

**Document handle**: The live interface for one Document, including its state, chart reads, transaction writes, resources, and revisions. _Avoid_: Project handle

**Document session**: The editor state in which a Document is currently mounted, including its path, format, dirty flag, and fingerprint. _Avoid_: Active project
