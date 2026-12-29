/**
 * The chart project section of the home screen.
 *
 * It owns the local query and presentation mode, renders the search and view
 * controls, and asks the welcome page to select or open an entry. The selection
 * itself lives one level up because the detail pane is its sibling.
 */
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DocumentSortField } from "../../../../core/global/documentStore/client.ts";
import { useTranslation } from "../../../../i18n/react.ts";
import { Button } from "../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { SearchField } from "../../../../design/components/input/SearchField.tsx";
import { Input } from "../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../design/components/segmented/Segmented.tsx";
import { Select } from "../../../../design/components/select/Select.tsx";
import { ProjectCards } from "./ProjectCards.tsx";
import { getHomeProjectCardsSnapshot, subscribeHomeProjectCards } from "../homeProjectCards.ts";
import { getProjectView, setProjectView, type ProjectView } from "../projectView.ts";
import { getProjectSort, type ProjectSort } from "../projectSort.ts";
import {
  buildProjectEntries,
  matchesProjectGroups,
  matchesProjectQuery,
  type ProjectEntry,
} from "./projectEntries.ts";
import { registerProjectShortcuts } from "./projectShortcuts.ts";
import {
  createProjectNavigationScheduler,
  type ProjectNavigationState,
} from "./projectNavigation.ts";
import { useAnchoredPopover } from "../../../../design/patterns/useAnchoredPopover.ts";
import { useAppRootHost } from "../../../../design/patterns/portalHost.tsx";
import { getProjectGroupFilter, setProjectGroupFilter } from "../projectGroupFilter.ts";

/**
 * Placeholder counts for the first project read. They cover the card region of
 * a typical window in either view; a shorter window clips the extra rows so
 * the skeleton itself never grows a scrollbar.
 */
const LIBRARY_SKELETON_ROWS = 20;
/** Wider tiles leave fewer rows visible; extra tiles fill a tall grid view. */
const LIBRARY_SKELETON_TILES = 30;
const EMPTY_GROUPS: ReadonlySet<string> = new Set();

/** Placeholder rows shown while the first project page is read. */
function ProjectSkeleton({ view }: { view: ProjectView }) {
  const count = view === "grid" ? LIBRARY_SKELETON_TILES : LIBRARY_SKELETON_ROWS;
  return (
    <div className="redux-project-cards" data-view={view} data-skeleton="true" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span className="project-card is-skeleton" key={index}>
          <span className="project-information">
            <span className="project-cover-frame" />
            <span className="project-copy">
              <span className="project-title-skeleton" />
              <span className="project-composer-skeleton" />
            </span>
          </span>
        </span>
      ))}
    </div>
  );
}

/** Project section: search, sort, view switch, cards, and empty states. */
export function ProjectPanel({
  selectedKey,
  openingProjectId,
  onSelect,
}: {
  selectedKey: string | null;
  openingProjectId: string | null;
  onSelect(key: string, preview: boolean): void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ProjectView>(getProjectView);
  const [sort, setSortState] = useState<ProjectSort>(getProjectSort);
  const [selectedGroups, setSelectedGroups] = useState<ReadonlySet<string> | null>(() => {
    const saved = getProjectGroupFilter();
    return saved === null ? null : new Set(saved);
  });
  const [groupFilterOpen, setGroupFilterOpen] = useState(false);
  const cards = useSyncExternalStore(
    subscribeHomeProjectCards,
    getHomeProjectCardsSnapshot,
    getHomeProjectCardsSnapshot,
  );
  const entries = useMemo(() => buildProjectEntries(cards), [cards]);
  const needle = query.trim().toLocaleLowerCase();
  const visibleEntries = useMemo(
    () =>
      entries.filter(
        (entry) =>
          matchesProjectGroups(entry, selectedGroups ?? EMPTY_GROUPS) &&
          matchesProjectQuery(entry, needle),
      ),
    [entries, needle, selectedGroups],
  );
  const groupOptions = useMemo(() => {
    const values = new Set(entries.map((entry) => entry.source.project.group));
    return [...values].sort((left, right) => left.localeCompare(right));
  }, [entries]);
  const allGroups = useMemo(() => new Set(groupOptions), [groupOptions]);
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const group = entry.source.project.group;
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return counts;
  }, [entries]);
  const effectiveSelectedGroups = selectedGroups ?? allGroups;
  const groupFilterActive = groupOptions.some((group) => !effectiveSelectedGroups.has(group));
  const groupFilterAnchor = useRef<HTMLButtonElement>(null);
  const groupFilterHost = useAppRootHost();
  const attachGroupFilterAnchor = useCallback((node: HTMLButtonElement | null) => {
    groupFilterAnchor.current = node;
    if (!node) {
      setGroupFilterOpen((open) => (open ? false : open));
    }
  }, []);
  const groupFilterPanel = useRef<HTMLElement>(null);
  const groupFilterPopover = useAnchoredPopover({
    open: groupFilterOpen,
    anchor: groupFilterAnchor,
    panel: groupFilterPanel,
    onClose: () => setGroupFilterOpen(false),
    align: "end",
    gap: 6,
    maxHeight: 480,
  });
  // Q/E walk the rows the search currently shows. The registry registration is
  // stable, so the handler reads the latest list and selection from a ref that
  // commits after each render instead of re-registering (and resetting a
  // user's custom key) on every change.
  const navigate = useRef<ProjectNavigationState>({
    entries: [],
    selectedKey: null,
    select: () => undefined,
  });
  const navigationScheduler = useRef<ReturnType<typeof createProjectNavigationScheduler> | null>(
    null,
  );
  /** Publishes any selection to the navigation cursor immediately. */
  const selectKey = useCallback(
    (key: string, preview: boolean) => {
      const nextKey = preview && navigate.current.selectedKey === key ? null : key;
      navigationScheduler.current?.sync(nextKey);
      navigate.current.selectedKey = nextKey;
      onSelect(key, preview);
    },
    [onSelect],
  );
  const selectEntry = useCallback(
    (entry: ProjectEntry, preview: boolean) => selectKey(entry.key, preview),
    [selectKey],
  );
  useLayoutEffect(() => {
    navigate.current = { entries: visibleEntries, selectedKey, select: selectKey };
  }, [selectedKey, selectKey, visibleEntries]);
  useEffect(() => {
    const scheduler = createProjectNavigationScheduler(
      () => navigate.current,
      (callback) => window.requestAnimationFrame(callback),
      (frame) => window.cancelAnimationFrame(frame),
    );
    navigationScheduler.current = scheduler;
    return () => {
      scheduler.dispose();
      navigationScheduler.current = null;
    };
  }, []);
  useEffect(
    () =>
      registerProjectShortcuts({
        previous: () => navigationScheduler.current?.move(-1),
        next: () => navigationScheduler.current?.move(1),
      }),
    [],
  );
  useEffect(() => {
    if (selectedGroups !== null) {
      setProjectGroupFilter([...selectedGroups]);
    }
  }, [selectedGroups]);
  // Edge-mounted actions stay visible independently of whether the list is
  // empty, filtered, or populated; this state only controls the empty copy.
  const projectEmpty =
    cards !== null &&
    (cards.phase === "ready" || cards.phase === "degraded") &&
    entries.length === 0 &&
    !needle;
  const projectFilterEmpty =
    cards !== null &&
    (cards.phase === "ready" || cards.phase === "degraded") &&
    entries.length > 0 &&
    visibleEntries.length === 0 &&
    !needle;
  /** Applies and persists a new presentation mode. */
  const chooseView = (next: ProjectView) => {
    setView(next);
    setProjectView(next);
  };
  /** Applies a sort locally and asks the service to reload in that order. */
  const chooseSort = (next: ProjectSort) => {
    setSortState(next);
    cards?.onSort(next);
  };
  /** Toggles one stored group without closing the multi-select popover. */
  const toggleGroup = (group: string) => {
    setSelectedGroups((previous) => {
      const next = new Set(previous ?? groupOptions);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  };
  const openEntry = useCallback(
    (entry: ProjectEntry) => cards?.onOpenProject(entry.source.project.id),
    [cards],
  );
  const exportEntry = useCallback(
    (entry: ProjectEntry) => cards?.onExportProject(entry.source.project.id),
    [cards],
  );
  const renameEntry = useCallback(
    (entry: ProjectEntry) => cards?.onRenameProject(entry.source.project),
    [cards],
  );
  const editGroupEntry = useCallback(
    (entry: ProjectEntry, groups: readonly string[]) =>
      cards?.onEditGroup(entry.source.project, groups),
    [cards],
  );
  const deleteEntry = useCallback(
    (entry: ProjectEntry) => cards?.onDelete(entry.source.project),
    [cards],
  );
  // Each option names both the field and the direction, so the control never
  // leaves the user guessing what its arrow means.
  const newest = t("workspace.welcome.project.sort.newest");
  const oldest = t("workspace.welcome.project.sort.oldest");
  const ascending = t("workspace.welcome.project.sort.az");
  const descending = t("workspace.welcome.project.sort.za");
  const sortOptions = [
    ["updated:desc", `${t("workspace.welcome.project.sort.updated")}, ${newest}`],
    ["updated:asc", `${t("workspace.welcome.project.sort.updated")}, ${oldest}`],
    ["created:desc", `${t("workspace.welcome.project.sort.created")}, ${newest}`],
    ["created:asc", `${t("workspace.welcome.project.sort.created")}, ${oldest}`],
    ["name:asc", `${t("workspace.welcome.project.sort.name")}, ${ascending}`],
    ["name:desc", `${t("workspace.welcome.project.sort.name")}, ${descending}`],
    ["composer:asc", `${t("workspace.welcome.project.sort.composer")}, ${ascending}`],
    ["composer:desc", `${t("workspace.welcome.project.sort.composer")}, ${descending}`],
    ["charter:asc", `${t("workspace.welcome.project.sort.charter")}, ${ascending}`],
    ["charter:desc", `${t("workspace.welcome.project.sort.charter")}, ${descending}`],
  ] as const;
  const groupFilterPanelView = (
    <section
      ref={groupFilterPanel}
      className={`redux-project-group-filter-popover${groupFilterOpen ? " is-open" : ""}`}
      role="dialog"
      aria-label={t("workspace.welcome.project.filter.label")}
      aria-hidden={!groupFilterOpen}
      inert={!groupFilterOpen}
      data-placement={groupFilterPopover.side}
      style={groupFilterPopover.style}
    >
      <div className="redux-project-group-filter-list">
        {groupOptions.length === 0 ? (
          <span className="redux-project-group-filter-empty">
            {t("workspace.welcome.project.filter.empty")}
          </span>
        ) : (
          groupOptions.map((group) => {
            const label = group;
            const id = `project-group-filter-${group}`;
            return (
              <label className="redux-project-group-filter-row" htmlFor={id} key={group}>
                <span className="redux-project-group-filter-label">
                  <span>{label}</span>
                  <span className="redux-project-group-filter-count">
                    {groupCounts.get(group) ?? 0}
                  </span>
                </span>
                <Input
                  id={id}
                  type="checkbox"
                  checked={effectiveSelectedGroups.has(group)}
                  aria-label={label}
                  onChange={() => toggleGroup(group)}
                />
              </label>
            );
          })
        )}
      </div>
    </section>
  );
  return (
    <section className="redux-welcome-project">
      <div className="redux-project-toolbar">
        <SearchField
          className="redux-project-search"
          value={query}
          onChange={setQuery}
          label={t("workspace.welcome.search.placeholder")}
          placeholder={t("workspace.welcome.search.placeholder")}
          clearLabel={t("common.action.clearSearch")}
        />
        <div className="redux-project-toolbar-actions">
          <Select
            className="redux-project-sort-select"
            aria-label={t("workspace.welcome.project.sort.label")}
            value={`${sort.field}:${sort.direction}`}
            disabled={!cards}
            onChange={(event) => {
              const [field, direction] = event.currentTarget.value.split(":");
              chooseSort({
                field: field as DocumentSortField,
                direction: direction === "asc" ? "asc" : "desc",
              });
            }}
          >
            {sortOptions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <div className="redux-project-group-filter">
            <IconButton
              ref={attachGroupFilterAnchor}
              icon="filter"
              size="md"
              label={t("workspace.welcome.project.filter.label")}
              active={groupFilterOpen || groupFilterActive}
              aria-haspopup="dialog"
              aria-expanded={groupFilterOpen}
              onClick={() => setGroupFilterOpen((open) => !open)}
            />
            {groupFilterHost && createPortal(groupFilterPanelView, groupFilterHost)}
          </div>
          <Segmented
            className="redux-project-view-switch"
            ariaLabel={t("workspace.welcome.project.view.label")}
            value={view}
            options={[
              {
                value: "list",
                label: <Icon name="list" size={16} />,
                ariaLabel: t("workspace.welcome.project.view.list"),
                title: t("workspace.welcome.project.view.list"),
              },
              {
                value: "grid",
                label: <Icon name="grid" size={16} />,
                ariaLabel: t("workspace.welcome.project.view.grid"),
                title: t("workspace.welcome.project.view.grid"),
              },
            ]}
            onChange={chooseView}
          />
        </div>
      </div>
      {cards?.phase === "loading" && !entries.length && <ProjectSkeleton view={view} />}
      {cards?.stale && cards.error && !needle && (
        <p className="hint redux-project-stale" role="status">
          {t("workspace.welcome.project.stale", { message: cards.error })}
        </p>
      )}
      {cards && cards.phase === "failed" && (
        <div className="redux-project-error" role="alert">
          <span className="redux-project-error-icon" aria-hidden="true">
            <Icon name="folder" size={22} />
          </span>
          <strong>{t("workspace.welcome.project.unavailable")}</strong>
          <span className="redux-project-empty-copy">{cards.error}</span>
          <Button variant="outlined" onClick={cards.onRetry}>
            {t("workspace.welcome.project.retry")}
          </Button>
        </div>
      )}
      {cards && (
        <ProjectCards
          entries={entries}
          query={needle}
          groups={effectiveSelectedGroups}
          loaded={cards.phase === "ready" || cards.phase === "degraded"}
          selectedKey={selectedKey}
          openingProjectId={openingProjectId}
          view={view}
          removingProjectId={cards.removingProjectId}
          onSelect={selectEntry}
          onOpen={openEntry}
          onExport={exportEntry}
          onRename={renameEntry}
          onEditGroup={editGroupEntry}
          onDelete={deleteEntry}
        />
      )}
      {projectEmpty && (
        <EmptyState
          icon="folder"
          title={t("workspace.welcome.project.empty")}
          description={t("workspace.welcome.project.emptyDescription")}
          className="redux-project-empty"
        />
      )}
      {needle && !visibleEntries.length && (
        <EmptyState
          variant="inline"
          title={t("workspace.welcome.search.empty")}
          className="redux-project-search-empty"
        />
      )}
      {projectFilterEmpty && (
        <EmptyState
          variant="inline"
          title={t("workspace.welcome.project.filter.noResults")}
          description={t("workspace.welcome.project.filter.noResultsDescription")}
          className="redux-project-search-empty"
        />
      )}
    </section>
  );
}
