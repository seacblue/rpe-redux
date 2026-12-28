/**
 * Installs a replacement session and transfers the editor listeners, recovery
 * clock, and media bindings onto it. Later replacements follow the same
 * path; callers keep reading the session through the provider.
 */
import {
  EditorSession,
  type SessionMutationGate,
} from "../../../../../../core/edit/session/session.ts";
import type { AutoSaveClock } from "../../../../../../core/edit/session/autosave.ts";
import type { HitSounds } from "../../../../../../core/media/hitsounds.ts";
import type { ProjectImages } from "../../../../../../core/media/images.ts";
import type { DocumentReplacement } from "./replacer.ts";
import { installChartRevisionSeed } from "../../../../../../core/edit/document/chartRevision.ts";
import { chartEditSeconds } from "../../../../../../core/global/chart/editTime.ts";

/** Session transfer and setup operations for one installed document. */
export interface DocumentInstallOptions {
  session: { current(): EditorSession; replace(session: EditorSession): void };
  mutationGate: SessionMutationGate;
  history: { limit(): number; onChange(): void };
  /** Publishes the final document revision after streamed digests arrive. */
  fingerprintReady?(session: EditorSession): void;
  resetSelectionView(): void;
  recovery: { clearDraft(): void; autoSave: Pick<AutoSaveClock, "reset"> };
  resetCurveDraft(): void;
  installRecord(
    document: Pick<DocumentReplacement, "assets" | "folders" | "name" | "diagnostics" | "readOnly">,
  ): void;
  resetEditClock(initialSeconds?: number): void;
  /**
   * Attach the new document to the installation-local charting ledger.
   *
   * @param baselineSeconds The document's persisted editing total. The ledger
   * starts counting after it, so time a chart arrived with never becomes local
   * editing time.
   */
  attachLocalStats?(session: EditorSession, baselineSeconds: number): void;
  hitSounds: Pick<HitSounds, "setProject">;
  images: Pick<ProjectImages, "load">;
  /** Re-applies editor preferences to the new session before the first frame. */
  applySettings(): void;
}

/** Own the listener transfer and new document setup; getters follow later replacements. */
export function createSessionInstaller(options: DocumentInstallOptions) {
  return (replacement: DocumentReplacement): void => {
    options.session.current().removeEventListener("change", options.history.onChange);
    if (!replacement.chartDocument && replacement.revisionSeed) {
      installChartRevisionSeed(replacement.chart, replacement.revisionSeed);
    }
    const session = replacement.chartDocument
      ? EditorSession.fromDocument(replacement.chartDocument, replacement.readOnly)
      : new EditorSession(replacement.chart, replacement.readOnly);
    session.setMutationGate(options.mutationGate);
    // Seed the clock before attaching the ledger: both must agree on the
    // document's persisted total, or the total becomes a local time delta.
    const initialEditSeconds = chartEditSeconds(replacement.chart);
    options.resetEditClock(initialEditSeconds);
    session.editSeconds = initialEditSeconds;
    options.session.replace(session);
    options.attachLocalStats?.(session, initialEditSeconds);
    options.resetSelectionView();
    session.history.limit = options.history.limit();
    session.addEventListener("change", options.history.onChange);
    if (session.chartDocument && !session.chartDocument.fingerprintReady) {
      void session.chartDocument.whenFingerprintReady().then(() => {
        options.fingerprintReady?.(session);
      });
    }
    options.recovery.clearDraft();
    options.recovery.autoSave.reset(performance.now());
    options.resetCurveDraft();
    options.installRecord(replacement);
    options.hitSounds.setProject(replacement.chart, replacement.assets, replacement.name);
    if (replacement.loadImages) {
      options.images.load(replacement.chart, replacement.assets, replacement.name);
    }
    // A replacement session starts from constructor defaults; adopt the
    // editor-wide preferences (multi-line merge, cut density, history limit)
    // before the first frame, or the panel switches disagree with the document.
    options.applySettings();
  };
}
