/**
 * Owns chart mutations, texture URL lifetime, and browser visibility; the
 * inspector owns pane rendering.
 */
import { flushSync } from "react-dom";
import { type Chart } from "../../../../../core/global/chart/chart.ts";
import {
  addElementGroup,
  elementGroupNames,
  renameElementGroup,
  type ElementGroupKind,
} from "../../../../../core/global/chart/elementGroups.ts";
import { groupNames } from "../../../../../core/global/chart/line/lineGroups.ts";
import {
  renameLineGroup,
  sanitizeLineGroupName,
} from "../../../../../core/global/chart/line/lineTreeEdits.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { createBlockArea } from "../../../../../core/edit/noise/blockAreaEdits.ts";
import {
  createMediaElement,
  updateMediaElement,
  type MediaElementPatch,
} from "../../../../../core/edit/media/mediaElementEdits.ts";
import { mediaElementAssetName } from "../../../../../core/global/chart/media/mediaElement.ts";
import { t } from "../../../../../i18n/index.ts";
import { DEFAULT_BUNDLED_LINE_TEXTURE_URL } from "../../../../platform/noteSkinBridge.ts";
import { editLineField, type LineField } from "./lineFieldEdits.ts";
import type { LinePanelState } from "./model.ts";
import { errorMessage } from "../../../../../core/utils/errors.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";

const DEFAULT_TEXTURE = "line.png";
const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

/** Case-insensitive, trimmed comparison used to reject duplicate group names. */
function sameGroupName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** One real project texture source; the bundled default is represented by its URL. */
export type LinePanelAsset = { name: string; bytes: Uint8Array } | { name: string; url: string };

/** Callbacks injected into the panel. */
export interface LinePanelOptions {
  state: LinePanelState;
  notify?: (message: string, kind?: string) => void;
  getAssets?: () => LinePanelAsset[];
  afterTexture?: () => void;
  /** Opens the image picker and adds the chosen files to the project assets. */
  onAddTexture?: () => Promise<string[]>;
}

/**
 * One texture the panel offers the view.
 *
 * `url` is empty when the chart references a texture the project does not carry
 * (an imported chart can name a file that was never extracted); the picker still
 * lists it so the current value is never silently dropped from the choices.
 */
export interface LinePanelTexture {
  name: string;
  url: string;
}

function textValue(form: HTMLFormElement, name: string): string {
  return String(new FormData(form).get(name) ?? "").trim();
}

function checkedValue(form: HTMLFormElement, name: string): boolean {
  return new FormData(form).get(name) === "on";
}

/**
 * Owns chart mutations, texture URL lifetime, and browser visibility; the
 * inspector owns pane rendering.
 */
export class LinePanel {
  private readonly state: LinePanelState;
  private readonly getSession: () => EditorSession;
  private readonly notify: (message: string, kind?: string) => void;
  private readonly getAssets: () => LinePanelAsset[];
  private readonly afterTexture: () => void;
  private readonly textureUrls: string[] = [];
  private textureCache: LinePanelTexture[] = [];
  private textureSignature = "";
  private readonly listScrollTop = { current: null as number | null };
  private renderVersion = 0;
  private disposed = false;

  /** Stores the dependency callbacks and starts with an empty texture cache. */
  constructor(
    getSession: () => EditorSession,
    { state, notify = () => {}, getAssets = () => [], afterTexture = () => {} }: LinePanelOptions,
  ) {
    this.state = state;
    this.getSession = getSession;
    this.notify = notify;
    this.getAssets = getAssets;
    this.afterTexture = afterTexture;
  }

  /** Releases every object URL created for the current texture cache. */
  private clearTextureUrls(): void {
    for (const url of this.textureUrls) {
      URL.revokeObjectURL(url);
    }
    this.textureUrls.length = 0;
  }

  /**
   * The textures the picker offers: project images, the bundled default, and
   * any texture the chart references by name (even when the file is missing).
   *
   * The picker renders these thumbnails during a render, so the object URLs are
   * created here and revoked by the next render or by `dispose()`.
   */
  private textures(assets = this.getAssets()): LinePanelTexture[] {
    const found = new Map<string, LinePanelTexture>();
    for (const asset of assets) {
      const { name } = asset;
      if (!IMAGE_NAME.test(name)) {
        continue;
      }
      const url =
        "bytes" in asset
          ? URL.createObjectURL(
              new Blob([asset.bytes.slice()], {
                type: `image/${(name.split(".").at(-1) ?? "").replace("jpg", "jpeg")}`,
              }),
            )
          : asset.url;
      if ("bytes" in asset) {
        this.textureUrls.push(url);
      }
      found.set(name, { name, url });
    }
    for (const line of this.getSession().chart.judgeLineList ?? []) {
      const name = String(line.Texture ?? "").trim();
      if (name && !found.has(name)) {
        found.set(name, { name, url: "" });
      }
    }
    for (const element of this.getSession().chart.mediaElementList ?? []) {
      const name = mediaElementAssetName(element);
      if (name && !found.has(name)) {
        found.set(name, { name, url: "" });
      }
    }
    if (!found.has(DEFAULT_TEXTURE)) {
      found.set(DEFAULT_TEXTURE, { name: DEFAULT_TEXTURE, url: DEFAULT_BUNDLED_LINE_TEXTURE_URL });
    }
    return [...found.values()].sort((a, b) => {
      if (a.name === DEFAULT_TEXTURE) {
        return -1;
      }
      if (b.name === DEFAULT_TEXTURE) {
        return 1;
      }
      return a.name.localeCompare(b.name);
    });
  }

  /** Writes a texture name to the target lines and commits the change. */
  setTexture(name: string, indices?: readonly number[]): void {
    const session = this.getSession();
    const sourceLines = session.chart.judgeLineList ?? [];
    const targets = [...new Set(indices?.length ? indices : [session.lineIndex])].filter(
      (index) => Number.isInteger(index) && index >= 0 && index < sourceLines.length,
    );
    if (!targets.length) {
      return;
    }
    const lines = [...sourceLines];
    for (const index of targets) {
      lines[index] = { ...lines[index], Texture: name || DEFAULT_TEXTURE };
    }
    session.commitChart(
      targets.length > 1
        ? t("editorPanels.linePanel.textureChangeBatch", { count: targets.length })
        : t("editorPanels.linePanel.textureChange"),
      { ...session.chart, judgeLineList: lines },
      session.selectionState(),
      undefined,
      { normalized: true },
    );
    this.afterTexture();
  }

  /**
   * Commits a chart but keeps the current line, notes, and events selected when
   * the active line index does not change.
   */
  commit(
    label: string,
    chart: Chart,
    index = this.getSession().lineIndex,
    normalized = false,
  ): boolean {
    const session = this.getSession();
    return session.commitLineChart(label, chart, index, { normalized });
  }

  /**
   * Apply one changed property to the current line or to a multi-line selection.
   *
   * Reading only the field that blurred is what makes batch editing safe: mixed
   * numeric controls are blank, and the untouched fields must not be written back
   * from the primary line's values.
   */
  applyLineField(
    form: HTMLFormElement,
    field: LineField,
    indices: readonly number[] = [this.getSession().lineIndex],
  ): void {
    const session = this.getSession();
    const targets = [...new Set(indices)].filter(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < (session.chart.judgeLineList?.length ?? 0),
    );
    if (!targets.length) {
      return;
    }
    const next = editLineField(session.chart, targets, {
      field,
      value: textValue(form, field),
      checked:
        field === "isCover" || field === "rotateWithFather" ? checkedValue(form, field) : undefined,
    });
    if (next === session.chart) {
      return;
    }
    this.commit(
      targets.length > 1
        ? t("editorPanels.linePanel.batchApplyLabel", { count: targets.length })
        : t("editorPanels.linePanel.applyLabel"),
      next,
      session.lineIndex,
      true,
    );
  }

  /**
   * Restore one property to the value a new judge line starts with.
   *
   * Per-line identity fields are reset one line at a time so a batch reset
   * never rejects the whole request; shared properties land in one commit.
   */
  resetLineField(
    field: LineField,
    indices: readonly number[] = [this.getSession().lineIndex],
  ): void {
    const session = this.getSession();
    const targets = [...new Set(indices)].filter(
      (index) =>
        Number.isInteger(index) && index >= 0 && index < (session.chart.judgeLineList?.length ?? 0),
    );
    if (!targets.length) {
      return;
    }
    const values: Record<LineField, { value: string; checked?: boolean }> = {
      name: { value: t("model.line.untitled") },
      group: { value: "0" },
      isCover: { value: "1", checked: true },
      zOrder: { value: "0" },
      bpmfactor: { value: "1" },
      anchorX: { value: "0.5" },
      anchorY: { value: "0.5" },
      attachUI: { value: "" },
      parent: { value: "" },
      rotateWithFather: { value: "", checked: false },
    };
    const edit = { field, ...values[field] };
    let next = session.chart;
    for (const index of targets) {
      next = editLineField(next, [index], edit);
    }
    if (next === session.chart) {
      return;
    }
    this.commit(t("editorPanels.linePanel.applyLabel"), next, session.lineIndex, true);
  }

  /**
   * Rename one folder after stripping expression characters and suffixing
   * reserved names into the first available slot.
   *
   * The folder panel keeps an uncontrolled name field, so a rejected name needs
   * a synchronous answer to roll the visible value back.
   */
  renameGroup(group: number, name: string): boolean {
    const session = this.getSession();
    const names = groupNames(session.chart);
    if (!Number.isInteger(group) || group < 0 || group >= names.length) {
      return false;
    }
    const next = sanitizeLineGroupName(
      name,
      names.filter((unused, current) => current !== group),
    );
    if (!next) {
      this.notify(t("editorPanels.linePanel.groupNameRequired"), "warning");
      return false;
    }
    if (names.some((existing, index) => index !== group && sameGroupName(existing, next))) {
      this.notify(t("editorPanels.linePanel.duplicateGroupName"), "warning");
      return false;
    }
    if (next === names[group]) {
      return true;
    }
    try {
      this.commit(
        t("editorPanels.linePanel.renameGroupLabel"),
        renameLineGroup(session.chart, group, next),
        session.lineIndex,
      );
      return true;
    } catch (error) {
      this.notify(errorMessage(error), "error");
      return false;
    }
  }

  /** Rename one noise-area or media-element folder and publish the chart update. */
  renameElementFolder(kind: ElementGroupKind, group: number, name: string): boolean {
    const session = this.getSession();
    try {
      const next = renameElementGroup(session.chart, kind, group, name);
      if (next === session.chart) {
        return true;
      }
      return this.commit(t("editorPanels.linePanel.renameGroupLabel"), next, session.lineIndex);
    } catch (error) {
      this.notify(errorMessage(error), "warning");
      return false;
    }
  }

  /** Add one image-backed media element using the first available image asset. */
  createMediaElement(group = 0): void {
    const asset = this.textures(this.getAssets()).find((candidate) =>
      /\.(?:png|jpe?g|gif)$/iu.test(candidate.name),
    );
    if (!asset) {
      this.notify(t("editorPanels.mediaElement.unsupportedResource"), "warning");
      return;
    }
    const result = createMediaElement(this.getSession(), {
      name: t("editorPanels.mediaElement.inspectorTitle"),
      assetName: asset.name,
      group,
      label: t("editorPanels.mediaElement.undo.create"),
    });
    if (!result.ok) {
      this.notify(result.error ?? t("editorPanels.mediaElement.unsupportedResource"), "error");
    }
  }

  /** Add one native noise area and select it in the chart-element panel. */
  createNoiseArea(group = 0): void {
    const result = createBlockArea(this.getSession(), {
      group,
      label: t("editorPanels.noiseArea.undo.create"),
    });
    if (!result.ok) {
      this.notify(result.error ?? t("editorPanels.noiseArea.add"), "error");
    }
  }

  /** Append one editor-owned folder for noise areas or media elements. */
  createElementFolder(kind: ElementGroupKind): number | null {
    const session = this.getSession();
    const names = elementGroupNames(session.chart, kind);
    const next = addElementGroup(
      session.chart,
      kind,
      t("editorPanels.linePanel.newFolderName", { index: names.length + 1 }),
    );
    const committed = this.commit(
      t("editorPanels.linePanel.addFolderLabel"),
      next,
      session.lineIndex,
    );
    return committed ? names.length : null;
  }

  /** Commit one inspector patch while preserving the other transform axis. */
  updateMediaElement(id: ChartObjectId, patch: MediaElementPatch): void {
    const result = updateMediaElement(this.getSession(), id, patch, {
      label: t("editorPanels.mediaElement.undo.update"),
    });
    if (!result.ok) {
      this.notify(result.error ?? "Unable to update media element", "error");
    }
  }

  /** Rebuilds the panel snapshot, reusing texture URLs while the asset signature holds. */
  render(): void {
    if (this.disposed) {
      return;
    }
    const session = this.getSession();
    if (!session?.chart) {
      return;
    }
    const assets = this.getAssets();
    const chartTextures = (session.chart.judgeLineList ?? [])
      .map((line) => String(line.Texture ?? "").trim())
      .concat(
        (session.chart.mediaElementList ?? []).map((element) =>
          [element.assetName, element.source, element.Texture]
            .map((value) => String(value ?? ""))
            .join("\u0002"),
        ),
      )
      .join("\u0000");
    // Rebuilding object URLs for every image on every selection made the tree
    // look like it reloaded: thumbnails restarted and the picker blinked. The
    // cache is keyed by the asset manifest and the names the chart references.
    const signature = `${assets.map((asset) => `${asset.name}:${"bytes" in asset ? `b${asset.bytes.length}` : "u"}`).join("\u0000")}\u0001${chartTextures}`;
    if (signature !== this.textureSignature) {
      this.clearTextureUrls();
      this.textureCache = this.textures(assets);
      this.textureSignature = signature;
    }
    this.renderVersion += 1;
    this.state.set({
      revision: this.renderVersion,
      props: {
        session,
        textures: this.textureCache,
        scrollTopRef: this.listScrollTop,
        onSelectLine: (index, scrollTop) => {
          this.listScrollTop.current = scrollTop;
          session.selectLine(index);
        },
        onCommit: (label, chart, index) => this.commit(label, chart, index),
        onApplyField: (field, form, indices) => {
          try {
            this.applyLineField(form, field, indices);
          } catch (error) {
            this.notify(errorMessage(error), "error");
          }
        },
        onResetField: (field, indices) => {
          try {
            this.resetLineField(field, indices);
          } catch (error) {
            this.notify(errorMessage(error), "error");
          }
        },
        onRenameGroup: (group, name) => this.renameGroup(group, name),
        onRenameElementFolder: (kind, group, name) => this.renameElementFolder(kind, group, name),
        onCreateMediaElement: (group) => this.createMediaElement(group),
        onCreateNoiseArea: (group) => this.createNoiseArea(group),
        onCreateMediaFolder: () => this.createElementFolder("mediaElements"),
        onCreateNoiseFolder: () => this.createElementFolder("noiseAreas"),
        onUpdateMediaElement: (id, patch) => this.updateMediaElement(id, patch),
        notify: this.notify,
      },
    });
  }

  /** Clears the published snapshot and releases texture URLs; later renders are ignored. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    flushSync(() => this.state.set(null));
    this.clearTextureUrls();
    this.textureCache = [];
    this.textureSignature = "";
  }
}
