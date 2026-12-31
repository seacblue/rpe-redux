/**
 * Renders the asset tree, its toolbar, the selection summary, and the pending
 * dialogs; edits arrive as callbacks from the panel model.
 *
 * Thumbnails track decode per URL, so an edited image returns to the skeleton
 * and a failed one stops loading.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import {
  AudioPlayer,
  type AudioPlayerHandle,
} from "../../../../../design/components/audio/AudioPlayer.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { AsyncImage } from "../../../../../design/components/image/AsyncImage.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { registerKeyClaim } from "../../../../platform/shortcuts/keyClaims.ts";
import { useEditorRuntimeValue } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import { useActiveWorkspaceModeId } from "../../../editor/workspace/container/workspaceModes.ts";
import { InspectorPage } from "../../../../chrome/inspectorPage/InspectorPage.tsx";
import type { ShaderParameterOverrides } from "../../../../../core/global/chart/shader/shaderEvents.ts";
import { tokenizeShader } from "./shaderSyntax.ts";
import {
  FILE_DRAG_EVENT,
  type FileDragEventDetail,
} from "../../../../../core/shell/shellEventNames.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { GlobalView } from "../../globalView.ts";
import { AssetDialogs } from "./AssetDialogs.tsx";
import type {
  AssetLibraryViewProps,
  AssetViewFile,
  AssetViewFolder,
  AssetViewKind,
} from "./model.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

function assetLabel(name: string): string {
  return name.split("/").at(-1) ?? name;
}

/** Render GLSL with lightweight, safe syntax colouring while preserving source text. */
function ShaderSourcePreview({ source }: { source: string }): React.JSX.Element {
  const tokens = useMemo(() => tokenizeShader(source), [source]);
  return (
    <pre>
      <code>
        {tokens.map((token, index) =>
          token.kind === "plain" ? (
            token.text
          ) : (
            <span key={`${index}:${token.kind}`} className={`asset-shader-token is-${token.kind}`}>
              {token.text}
            </span>
          ),
        )}
      </code>
    </pre>
  );
}

/** Lets the asset owner choose which detected uniforms become inspector parameters. */
function ShaderParameterConfiguration({
  selected,
  onChange,
}: {
  selected: NonNullable<AssetLibraryViewProps["selected"]>;
  onChange(name: string, overrides: ShaderParameterOverrides): void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const parameters = selected.shaderParameters ?? [];
  if (!parameters.length) {
    return null;
  }
  const stored = selected.shaderParameterOverrides;
  const base = Object.fromEntries(
    parameters.map((parameter) => [
      parameter.name,
      stored?.[parameter.name] ?? { enabled: stored === null },
    ]),
  );
  const update = (name: string, patch: Record<string, unknown>) => {
    onChange(selected.name, {
      ...base,
      [name]: { ...base[name], ...patch },
    });
  };
  return (
    <section className="asset-shader-parameters">
      <strong>{t("editorPanels.assetLibrary.shaderParametersTitle")}</strong>
      {parameters.map((parameter) => {
        const override = base[parameter.name];
        const enabled = Boolean(override.enabled);
        return (
          <div className="asset-shader-parameter" key={parameter.name}>
            <label className="asset-shader-parameter-toggle">
              <Input
                type="checkbox"
                checked={enabled}
                onChange={(event) =>
                  update(parameter.name, { enabled: event.currentTarget.checked })
                }
              />
              <code>{parameter.name}</code>
            </label>
            {enabled && (
              <FieldRow
                layout="split"
                density="compact"
                className="asset-shader-parameter-alias"
                label={t("editorPanels.assetLibrary.shaderParameterLabel")}
                control={(id) => (
                  <Input
                    id={id}
                    type="text"
                    value={override.label ?? ""}
                    placeholder={parameter.name}
                    onChange={(event) =>
                      update(parameter.name, { label: event.currentTarget.value })
                    }
                  />
                )}
              />
            )}
          </div>
        );
      })}
    </section>
  );
}

/**
 * Shows a spinner until one image URL finishes decoding.
 *
 * Large images, especially animated GIFs, can occupy the main thread for several
 * frames after `<img>` mounts. Tracking the URL keeps completed thumbnails visible,
 * returns edited images to loading when their URL changes, and treats failures as
 * terminal so a broken asset cannot leave the spinner running forever.
 */
function AssetThumb({
  url,
  alt,
  kind,
  missing = false,
}: {
  url: string;
  alt: string;
  kind: AssetViewKind;
  missing?: boolean;
}): React.JSX.Element {
  if (missing) {
    return (
      <span className="asset-image asset-missing" aria-hidden="true">
        <AsyncImage src={url} alt="" loading="lazy" decoding="async" />
      </span>
    );
  }
  if (kind === "audio") {
    return (
      <span className="asset-image asset-audio" aria-hidden="true">
        <Icon name="music" size={20} />
      </span>
    );
  }
  if (kind === "shader") {
    return (
      <span className="asset-image asset-shader" aria-hidden="true">
        <Icon name="extension" size={20} />
      </span>
    );
  }
  return (
    <span className="asset-image">
      {/* The URL already exists, so this only defers decode; a large library
          otherwise decodes every thumbnail on first paint. */}
      <AsyncImage
        src={url}
        alt={alt}
        loading="lazy"
        decoding="async"
        fallback={<Icon name="image" size={20} />}
      />
    </span>
  );
}

/** One static project asset; details owns every asset mutation. */
function AssetFileRow({
  file,
  onSelect,
}: {
  file: AssetViewFile;
  onSelect(name: string): void;
}): React.JSX.Element {
  return (
    <ListRow
      as="button"
      type="button"
      selected={file.selected}
      className={`asset-row${file.missing ? " is-missing" : ""}`}
      data-asset-name={file.name}
      data-asset-kind={file.kind}
      data-asset-missing={file.missing ? "true" : undefined}
      onClick={() => onSelect(file.name)}
    >
      <AssetThumb url={file.url} alt={file.file} kind={file.kind} missing={file.missing} />
      <span className="asset-row-name">{file.file}</span>
    </ListRow>
  );
}

/** One static folder section with clickable assets and nested child folders. */
function AssetFolderView({
  folder,
  selectedFolder,
  collapsedFolders,
  onToggle,
  onSelect,
  onReplaceMissing,
  onSelectFolder,
  empty = false,
}: {
  folder: AssetViewFolder;
  selectedFolder: string;
  collapsedFolders: ReadonlySet<string>;
  onToggle(path: string): void;
  onSelect(name: string): void;
  onReplaceMissing(name: string): void;
  onSelectFolder(path: string): void;
  empty?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const collapsed = collapsedFolders.has(folder.path);
  return (
    <TreeFolder
      label={folder.name}
      className={`asset-folder${folder.path === selectedFolder ? " is-selected" : ""}`}
      selected={folder.path === selectedFolder}
      folded={collapsed}
      headerClassName="asset-folder-header"
      bodyClassName="asset-folder-body"
      rowsClassName="asset-folder-rows"
      reserveDragSpace={false}
      name={
        <Button
          type="button"
          variant="plain"
          className="redux-tree-folder-name"
          onClick={() => onSelectFolder(folder.path)}
        >
          {folder.name}
        </Button>
      }
      onToggle={() => onToggle(folder.path)}
      onFolderClick={() => onToggle(folder.path)}
      expandLabel={t("editorPanels.assetLibrary.expandFolder", { name: folder.name })}
      collapseLabel={t("editorPanels.assetLibrary.collapseFolder", { name: folder.name })}
      data-folder-path={folder.path}
    >
      {folder.files.length > 0 && (
        <div className="asset-folder-items">
          {folder.files.map((file) => (
            <AssetFileRow key={file.name} file={file} onSelect={onSelect} />
          ))}
        </div>
      )}
      {empty && (
        <EmptyState
          variant="inline"
          title={t("editorPanels.assetLibrary.empty")}
          className="asset-folder-empty"
        />
      )}
      {folder.folders.map((child) => (
        <AssetFolderView
          key={child.path}
          folder={child}
          selectedFolder={selectedFolder}
          collapsedFolders={collapsedFolders}
          onToggle={onToggle}
          onSelect={onSelect}
          onReplaceMissing={onReplaceMissing}
          onSelectFolder={onSelectFolder}
        />
      ))}
    </TreeFolder>
  );
}

/**
 * The asset library list and the selected asset's details.
 *
 * The panel title lives in `AssetsPanel` so it stays on screen while the tree is
 * still being built; this component mounts once a snapshot is ready.
 *
 * Root assets live in the Default group so the tree reads like the judge-line
 * tree: one folder header, then its asset cards. The group is deletable once it
 * is empty; importing into a fully empty library recreates it. Imported files go
 * to the selected folder, and the library follows the judge-line list layout.
 * Selecting an asset replaces the whole list with its detail page; returning
 * performs the reverse swap instead of composing both surfaces side by side.
 */
export function AssetLibraryView({
  files,
  folders,
  empty,
  rootVisible,
  blank,
  rootIndex,
  selected,
  selectedFolder,
  selectedFolderExists,
  selectedFolderCount,
  onAdd,
  onCreateFolder,
  onSelectFolder,
  onDeleteFolder,
  onFiles,
  addInputRef,
  onSelect,
  onLeaveDetails,
  onRename,
  onReplaceMissing,
  onConfigureShader,
  onOpenExternal,
  onDelete,
}: AssetLibraryViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const view: GlobalView = "list";
  const [importDragging, setImportDragging] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const audioPlayer = useRef<AudioPlayerHandle>(null);
  const activeInspector = useEditorRuntimeValue((runtime) => runtime.ui.activeInspector, "");
  const activeWorkspaceMode = useActiveWorkspaceModeId();
  const assetsActive = activeInspector === "assets" || activeWorkspaceMode === "assets";
  const toggleFolder = (path: string) => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };
  useEffect(() => {
    const onDragState = (event: Event): void => {
      const detail = (event as CustomEvent<FileDragEventDetail | string>).detail;
      const state = typeof detail === "string" ? detail : detail?.type;
      setImportDragging(state === "enter" || state === "over");
    };
    window.addEventListener(FILE_DRAG_EVENT, onDragState);
    return () => window.removeEventListener(FILE_DRAG_EVENT, onDragState);
  }, []);

  useEffect(() => {
    if (selected?.kind !== "audio" || !assetsActive) {
      return undefined;
    }
    // While the audio details are the active surface, Space belongs to the
    // preview. The editor dispatcher supplies the shortcut context, so the
    // claim does no DOM lookup of its own.
    return registerKeyClaim((event, context) => {
      if (
        event.key !== " " ||
        event.repeat ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        context.textEntry ||
        context.surface !== null
      ) {
        return false;
      }
      const player = audioPlayer.current;
      if (!player) {
        return false;
      }
      player.toggle();
      return true;
    });
  }, [assetsActive, selected?.kind]);

  const folderName = selectedFolder || t("editorPanels.assetLibrary.defaultFolder");
  const deleteLabel = selected
    ? t("editorPanels.assetLibrary.deleteSelected")
    : t("editorPanels.assetLibrary.deleteGroup");
  const orderedFolders = [...folders];
  if (rootVisible) {
    orderedFolders.splice(Math.min(rootIndex, orderedFolders.length), 0, {
      path: "",
      name: t("editorPanels.assetLibrary.defaultFolder"),
      count: files.length,
      files,
      folders: [],
    });
  }

  const treeFace = (
    <div className="asset-tree-shell">
      <input
        ref={addInputRef}
        type="file"
        accept="image/*,audio/*,.glsl,.frag,.vert,.vsh,.fsh,.shader"
        multiple
        hidden
        onChange={(event) => onFiles(event.currentTarget.files)}
      />
      <div
        className="asset-tree"
        data-layout={view}
        role="tree"
        aria-label={t("editorPanels.assetLibrary.title")}
        tabIndex={0}
      >
        {!blank &&
          orderedFolders.map((folder) => (
            <AssetFolderView
              key={folder.path || "root"}
              folder={folder}
              selectedFolder={selectedFolder}
              collapsedFolders={collapsedFolders}
              onToggle={toggleFolder}
              onSelect={onSelect}
              onReplaceMissing={onReplaceMissing}
              onSelectFolder={onSelectFolder}
              empty={folder.path === "" ? empty : false}
            />
          ))}
        {blank && (
          <EmptyState
            icon="folder"
            title={t("editorPanels.assetLibrary.emptyState.title")}
            description={t("editorPanels.assetLibrary.emptyState.description")}
          />
        )}
      </div>
      {importDragging && (
        <div className="asset-drop-overlay" role="status" aria-live="polite">
          <div className="asset-drop-card">
            <span className="asset-drop-icon" aria-hidden="true">
              <Icon name="open" size={24} />
            </span>
            <strong>{t("editorPanels.assetLibrary.drop.title")}</strong>
            <small>{t("editorPanels.assetLibrary.drop.folder", { folder: folderName })}</small>
          </div>
        </div>
      )}
      <FooterBar className="asset-tree-footer">
        <FooterActions className="asset-tree-footer-actions">
          <Button type="button" variant="outlined" onClick={() => onCreateFolder()}>
            <Icon name="plus" size={14} />
            <span className="redux-button-label">
              {t("editorPanels.assetLibrary.newFolderButton")}
            </span>
          </Button>
          {((selected && !selected.missing) || (selectedFolderExists && !blank && !selected)) && (
            <Button
              type="button"
              variant="danger"
              disabled={!selected && selectedFolderCount > 0}
              data-tip-title={
                !selected && selectedFolderCount > 0
                  ? t("editorPanels.assetLibrary.deleteFolder.notEmpty", {
                      count: selectedFolderCount,
                    })
                  : deleteLabel
              }
              onClick={selected ? onDelete : () => onDeleteFolder(selectedFolder)}
            >
              <Icon name="trash" size={14} />
              <span className="redux-button-label">{deleteLabel}</span>
            </Button>
          )}
          <Button type="button" variant="solid" onClick={onAdd}>
            <Icon name="plus" size={14} />
            <span className="redux-button-label">{t("editorPanels.assetLibrary.addImages")}</span>
          </Button>
        </FooterActions>
      </FooterBar>
    </div>
  );
  const detailsFace = selected && (
    <div className="asset-details-page">
      <header className="asset-details-header">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="asset-details-back"
          onClick={onLeaveDetails}
        >
          <Icon name="chevronLeft" size={14} />
          <span>{t("editorPanels.assetLibrary.backToList")}</span>
        </Button>
        <strong className="asset-details-name">{assetLabel(selected.name)}</strong>
      </header>
      <div className="asset-details">
        {selected.missing ? (
          <div className="asset-missing-details">
            <AssetThumb url={selected.url} alt="" kind={selected.kind} missing />
            <p>{t("editorPanels.assetLibrary.missingDescription")}</p>
            <Button type="button" variant="solid" onClick={() => onReplaceMissing(selected.name)}>
              {t("editorPanels.assetLibrary.replaceMissing")}
            </Button>
          </div>
        ) : selected.kind === "audio" ? (
          <AudioPlayer ref={audioPlayer} src={selected.url} label={assetLabel(selected.name)} />
        ) : selected.kind === "shader" ? (
          <>
            <div className="asset-shader-preview">
              <ShaderSourcePreview source={selected.text ?? ""} />
            </div>
            <ShaderParameterConfiguration selected={selected} onChange={onConfigureShader} />
          </>
        ) : (
          <AssetThumb url={selected.url} alt={selected.name} kind={selected.kind} />
        )}
        <div className="asset-detail-actions">
          {!selected.missing && (
            <Button type="button" variant="outlined" onClick={() => onRename()}>
              {t("common.action.rename")}
            </Button>
          )}
          {!selected.missing && (
            <Button type="button" variant="outlined" onClick={onOpenExternal}>
              <Icon name="external" size={14} />
              {t("editorPanels.assetLibrary.openExternal")}
            </Button>
          )}
          {!selected.missing && (
            <Button type="button" variant="danger" onClick={onDelete}>
              <Icon name="trash" size={14} />
              {t("editorPanels.assetLibrary.deleteSelected")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="asset-library-view" data-view={selected ? "detail" : "list"}>
      <InspectorPage key={selected ? "detail" : "list"}>
        {selected ? detailsFace : treeFace}
      </InspectorPage>
      <AssetDialogs />
    </div>
  );
}
