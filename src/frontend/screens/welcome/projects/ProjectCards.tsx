/**
 * The home project's rows and tiles.
 *
 * Entries carry the title, composer, and group for the carousel; the
 * selected entry's remaining metadata lives in the detail pane. A click selects
 * only: opening is the detail pane's own Open button, so a stray click on a card
 * never replaces the chart being edited.
 *
 * The card also owns the right-click menu and the two transient card states:
 * the "new" marker for a just-imported chart, and the skeleton that stands in
 * while a confirmed delete is in flight.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { useTranslation, type Translator } from "../../../../i18n/react.ts";
import { Button } from "../../../../design/components/button/Button.tsx";
import { AsyncImage } from "../../../../design/components/image/AsyncImage.tsx";
import { usePresenceList } from "../../../../design/patterns/usePresenceList.ts";
import type { ProjectView } from "../projectView.ts";
import { matchesProjectGroups, matchesProjectQuery, type ProjectEntry } from "./projectEntries.ts";
import { projectSelectionScrollTop } from "./projectCardNavigation.ts";
import { normalizeProjectGroup } from "./projectGroups.ts";
import { ProjectDialogs } from "./ProjectDialogs.tsx";
import { openRestorePrompt } from "../../editor/workspace/document/restore/restorePrompt.ts";
import { showToast } from "../../../../design/patterns/ToastHost.tsx";
import {
  ContextMenuPopup,
  createContextMenuState,
  type ContextMenuAction,
  type ContextMenuSnapshot,
} from "../../../overlays/contextMenu/ContextMenuPopup.tsx";
import { ContextMenuRows } from "../../../overlays/contextMenu/ContextMenuRows.tsx";
import { errorMessage } from "../../../../core/utils/errors.ts";

/** Stable key for the presence list; defined once so the hook's effect is stable. */
const entryKey = (entry: ProjectEntry): string => entry.key;

/** How long a newly imported chart keeps its marker. */
const NEW_ENTRY_MARKER_MS = 2800;

/** Cover image that lets the shared decode handshake choose the placeholder. */
const CardCover = memo(function CardCover({ url }: { url: string }) {
  return (
    <span className="project-cover-frame" aria-hidden="true">
      <AsyncImage
        src={url}
        alt=""
        className="project-cover"
        fallback={<span className="project-cover-placeholder" />}
      />
    </span>
  );
});

/** Props for one project card, kept narrow so keyboard selection only updates two cards. */
interface ProjectCardProps {
  entry: ProjectEntry;
  selected: boolean;
  leaving: boolean;
  skeleton: boolean;
  entering: boolean;
  translate: Translator["t"];
  onSelect(entry: ProjectEntry, preview: boolean): void;
  onOpen(entry: ProjectEntry): void;
  onExport(entry: ProjectEntry): void;
  onRename(entry: ProjectEntry): void;
  onDelete(entry: ProjectEntry): void;
  onContextMenu(event: MouseEvent<HTMLButtonElement>, entry: ProjectEntry): void;
}

/** Renders one stable card so changing the selection does not reconcile the whole list. */
const ProjectCard = memo(function ProjectCard({
  entry,
  selected,
  leaving,
  skeleton,
  entering,
  translate,
  onSelect,
  onContextMenu,
}: ProjectCardProps) {
  return (
    <Button
      type="button"
      variant="plain"
      className={`project-card${skeleton ? " is-skeleton" : ""}`}
      data-selected={selected && !skeleton}
      data-entering={entering ? "true" : undefined}
      data-leaving={leaving ? "true" : undefined}
      data-entry-key={entry.key}
      data-project-id={entry.source.project.id}
      disabled={skeleton}
      aria-busy={skeleton || undefined}
      aria-current={selected && !skeleton ? "true" : undefined}
      onClick={() => onSelect(entry, true)}
      onContextMenu={(event) => {
        if (!skeleton) {
          onContextMenu(event, entry);
        }
      }}
    >
      {skeleton ? (
        <CardSkeleton />
      ) : (
        <span className="project-information">
          <CardCover key={`${entry.key}:${entry.cover}`} url={entry.cover} />
          <span className="project-copy">
            <span className="project-title">{entry.title}</span>
            <span className="project-composer">{entry.composer}</span>
          </span>
          <span
            className="project-level"
            data-tip-title={`${translate("editor.home.field.groupLabel")}: ${normalizeProjectGroup(entry.source.project.group)}`}
          >
            {normalizeProjectGroup(entry.source.project.group)}
          </span>
          {entering && (
            <span className="project-new">{translate("workspace.welcome.project.new")}</span>
          )}
        </span>
      )}
    </Button>
  );
});

/** Placeholder anatomy shared by the first-read skeleton and a pending delete. */
function CardSkeleton() {
  return (
    <span className="project-information">
      <span className="project-cover-frame" />
      <span className="project-copy">
        <span className="project-title-skeleton" />
        <span className="project-composer-skeleton" />
      </span>
    </span>
  );
}

/**
 * Track keys that appeared after the project's first settled read.
 *
 * The first non-empty list is the project's existing content, not a burst of
 * new charts, so it never animates or carries a marker. A key that shows up
 * later is an import or a new document.
 */
function useNewEntryKeys(entries: readonly ProjectEntry[], loaded: boolean): ReadonlySet<string> {
  const seen = useRef<ReadonlySet<string> | null>(null);
  const timers = useRef(new Map<string, number>());
  const [newKeys, setNewKeys] = useState<ReadonlySet<string>>(() => new Set());

  useLayoutEffect(() => {
    if (seen.current === null && !(loaded || entries.length > 0)) {
      return;
    }
    const keys = new Set(entries.map(entryKey));
    if (seen.current === null) {
      seen.current = keys;
      return;
    }
    const added = [...keys].filter((key) => !seen.current?.has(key));
    seen.current = keys;
    if (!added.length) {
      return;
    }
    setNewKeys((previous) => {
      const next = new Set(previous);
      for (const key of added) {
        next.add(key);
      }
      return next;
    });
    for (const key of added) {
      const timer = timers.current.get(key);
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timers.current.set(
        key,
        window.setTimeout(() => {
          timers.current.delete(key);
          setNewKeys((previous) => {
            if (!previous.has(key)) {
              return previous;
            }
            const next = new Set(previous);
            next.delete(key);
            return next;
          });
        }, NEW_ENTRY_MARKER_MS),
      );
    }
  }, [entries, loaded]);

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      for (const timer of activeTimers.values()) {
        window.clearTimeout(timer);
      }
      activeTimers.clear();
    };
  }, []);

  return newKeys;
}

/** Props for the project card list. */
export interface ProjectCardsProps {
  /** Every stored entry, before the search filter narrows the visible rows. */
  entries: readonly ProjectEntry[];
  /** Lower-cased search text; filtering never plays the removal animation. */
  query: string;
  /** Stored group values selected by the filter popover; empty means all. */
  groups: ReadonlySet<string>;
  /** The project has finished its first read, so the first list is not "new". */
  loaded: boolean;
  selectedKey: string | null;
  /** Project currently being opened; context-menu opens are locked meanwhile. */
  openingProjectId: string | null;
  view: ProjectView;
  /** Project id whose delete request is in flight. */
  removingProjectId: string | null;
  onSelect(entry: ProjectEntry, preview: boolean): void;
  onOpen(entry: ProjectEntry): void;
  onExport(entry: ProjectEntry): void;
  onRename(entry: ProjectEntry): void;
  onEditGroup(entry: ProjectEntry, groups: readonly string[]): void;
  onDelete(entry: ProjectEntry): void;
}

/** Renders project entries as rows or tiles. */
export function ProjectCards({
  entries,
  query,
  groups,
  loaded,
  selectedKey,
  openingProjectId,
  view,
  removingProjectId,
  onSelect,
  onOpen,
  onExport,
  onRename,
  onEditGroup,
  onDelete,
}: ProjectCardsProps): React.JSX.Element {
  const { t: translate } = useTranslation();
  const presence = usePresenceList(entries, entryKey);
  const newKeys = useNewEntryKeys(entries, loaded);
  const container = useRef<HTMLDivElement>(null);
  const menu = useMemo(() => createContextMenuState<ContextMenuSnapshot>(), []);
  const removingKey = removingProjectId ? `project:${removingProjectId}` : null;
  const visible = useMemo(
    () =>
      presence.items.filter(
        (entry) => matchesProjectGroups(entry, groups) && matchesProjectQuery(entry, query),
      ),
    [groups, presence.items, query],
  );
  // A stable key signature lets layout correction react to list replacement or
  // reordering without running after every ordinary React render.
  const visibleKeys = useMemo(() => visible.map((entry) => entry.key).join("\u0000"), [visible]);
  const groupOptions = useMemo(
    () => [...new Set(entries.map((entry) => entry.source.project.group))].sort(),
    [entries],
  );

  // Keyboard navigation can move the selection beyond the scroll viewport; a
  // card that is already visible must not move the list under the pointer.
  useLayoutEffect(() => {
    if (!selectedKey) {
      return;
    }
    const list = container.current;
    const node = list?.querySelector<HTMLElement>(`[data-entry-key="${CSS.escape(selectedKey)}"]`);
    if (!list || !node) {
      return;
    }
    const listRect = list.getBoundingClientRect();
    const cardRect = node.getBoundingClientRect();
    const nextScrollTop = projectSelectionScrollTop(
      {
        scrollTop: list.scrollTop,
        clientHeight: list.clientHeight,
        scrollHeight: list.scrollHeight,
        top: listRect.top,
      },
      { top: cardRect.top, bottom: cardRect.bottom },
    );
    if (nextScrollTop !== null && nextScrollTop !== list.scrollTop) {
      list.scrollTop = nextScrollTop;
    }
  }, [selectedKey, view, visibleKeys]);

  /** Opens the card menu at the pointer and selects the chart it belongs to. */
  const openMenu = useCallback(
    (event: MouseEvent<HTMLButtonElement>, entry: ProjectEntry) => {
      if (openingProjectId !== null) {
        return;
      }
      event.preventDefault();
      onSelect(entry, false);
      const actions: ContextMenuAction[] = [
        {
          id: "project.open",
          label: translate("workspace.welcome.project.open"),
          icon: "open",
          run: () => onOpen(entry),
        },
        {
          id: "project.restoreBackup",
          label: translate("workspace.welcome.project.restoreBackup"),
          icon: "recover",
          run: () => {
            void openRestorePrompt(entry.source.project.id).catch((error) => {
              showToast({
                message: errorMessage(error),
                level: "error",
              });
            });
          },
        },
        {
          id: "project.export",
          label: translate("workspace.welcome.project.export"),
          icon: "export",
          run: () => onExport(entry),
        },
        {
          id: "project.rename",
          label: translate("workspace.welcome.project.rename"),
          icon: "pencil",
          run: () => onRename(entry),
        },
        {
          id: "project.group",
          label: translate("workspace.welcome.project.group.action"),
          icon: "folder",
          run: () => onEditGroup(entry, groupOptions),
        },
        {
          id: "project.delete",
          label: translate("workspace.welcome.project.delete"),
          icon: "trash",
          danger: true,
          run: () => onDelete(entry),
        },
      ];
      menu.set({
        owner: event.currentTarget,
        x: event.clientX,
        y: event.clientY,
        align: "start",
        actions,
      });
    },
    [
      groupOptions,
      menu,
      onDelete,
      onEditGroup,
      onExport,
      onOpen,
      onRename,
      onSelect,
      openingProjectId,
      translate,
    ],
  );

  return (
    <>
      <div className="redux-project-cards" data-view={view} ref={container}>
        {visible.map((entry) => {
          const selected = entry.key === selectedKey;
          const leaving = presence.leaving.has(entry.key);
          const skeleton = entry.key === removingKey || leaving;
          const entering = !skeleton && newKeys.has(entry.key);
          return (
            <ProjectCard
              key={entry.key}
              entry={entry}
              selected={selected}
              leaving={leaving}
              skeleton={skeleton}
              entering={entering}
              translate={translate}
              onSelect={onSelect}
              onOpen={onOpen}
              onExport={onExport}
              onRename={onRename}
              onDelete={onDelete}
              onContextMenu={openMenu}
            />
          );
        })}
      </div>
      <ContextMenuPopup
        store={menu}
        label={translate("workspace.welcome.project.cardMenu")}
        className="redux-project-card-menu"
      >
        {(snapshot, close) => <ContextMenuRows actions={snapshot.actions} close={close} />}
      </ContextMenuPopup>
      <ProjectDialogs />
    </>
  );
}
