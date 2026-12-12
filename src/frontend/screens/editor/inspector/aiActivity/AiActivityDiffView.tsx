/**
 * Renders the structured diff summary (entity count chips, affected lines, beat
 * range, and localized field changes) for one AI Code Cell transaction record.
 */
import type {
  TransactionCollectionCounts,
  TransactionDiffSummary,
  TransactionFieldChange,
} from "../../../../../core/edit/transaction/contract.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { MessageKey } from "../../../../../i18n/index.ts";

const MAX_VISIBLE_FIELD_CHANGES = 16;

const changeActionKeys: Readonly<Record<TransactionFieldChange["action"], MessageKey>> =
  Object.freeze({
    insert: "editorPanels.aiActivity.changeAction.insert",
    update: "editorPanels.aiActivity.changeAction.update",
    delete: "editorPanels.aiActivity.changeAction.delete",
  });

const changeKindKeys: Readonly<Record<TransactionFieldChange["kind"], MessageKey>> = Object.freeze({
  metadata: "editorPanels.aiActivity.changeKind.metadata",
  timing: "editorPanels.aiActivity.changeKind.timing",
  line: "editorPanels.aiActivity.changeKind.line",
  lineGroup: "editorPanels.aiActivity.changeKind.lineGroup",
  note: "editorPanels.aiActivity.changeKind.note",
  event: "editorPanels.aiActivity.changeKind.event",
  shaderEvent: "editorPanels.aiActivity.changeKind.shaderEvent",
  blockArea: "editorPanels.aiActivity.changeKind.blockArea",
  marker: "editorPanels.aiActivity.changeKind.marker",
});

/** Whether a collection count triple has at least one non-zero mutation. */
function hasCounts(counts: TransactionCollectionCounts | undefined): boolean {
  return Boolean(counts && (counts.inserted > 0 || counts.updated > 0 || counts.deleted > 0));
}

/** Formats a decimal beat boundary cleanly for compact diff readouts. */
function formatBeatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/u, "");
}

/** Renders the structured diff metrics, beat range, affected lines, and field changes. */
export function TransactionDiffView({ diff }: { diff: TransactionDiffSummary }) {
  const { t } = useTranslation();
  const visibleChanges = diff.changes.slice(0, MAX_VISIBLE_FIELD_CHANGES);
  const hiddenChanges = Math.max(0, diff.changes.length - visibleChanges.length);
  return (
    <div className="redux-ai-activity-diff" data-ai-activity-diff>
      <div className="redux-ai-activity-diff-chips">
        {hasCounts(diff.lines) && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.lines", {
              inserted: diff.lines.inserted,
              updated: diff.lines.updated,
              deleted: diff.lines.deleted,
            })}
          </span>
        )}
        {hasCounts(diff.notes) && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.notes", {
              inserted: diff.notes.inserted,
              updated: diff.notes.updated,
              deleted: diff.notes.deleted,
            })}
          </span>
        )}
        {hasCounts(diff.events) && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.events", {
              inserted: diff.events.inserted,
              updated: diff.events.updated,
              deleted: diff.events.deleted,
            })}
          </span>
        )}
        {hasCounts(diff.shaderEvents) && diff.shaderEvents && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.shaderEvents", {
              inserted: diff.shaderEvents.inserted,
              updated: diff.shaderEvents.updated,
              deleted: diff.shaderEvents.deleted,
            })}
          </span>
        )}
        {hasCounts(diff.blockAreas) && diff.blockAreas && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.blockAreas", {
              inserted: diff.blockAreas.inserted,
              updated: diff.blockAreas.updated,
              deleted: diff.blockAreas.deleted,
            })}
          </span>
        )}
        {hasCounts(diff.markers) && diff.markers && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.markers", {
              inserted: diff.markers.inserted,
              updated: diff.markers.updated,
              deleted: diff.markers.deleted,
            })}
          </span>
        )}
        {diff.metadataFields.length > 0 && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.metadata", {
              fields: diff.metadataFields.join(", "),
            })}
          </span>
        )}
        {diff.timingChanged && (
          <span className="redux-ai-activity-chip">{t("editorPanels.aiActivity.diff.timing")}</span>
        )}
        {diff.lineGroupsChanged && (
          <span className="redux-ai-activity-chip">
            {t("editorPanels.aiActivity.diff.lineGroups")}
          </span>
        )}
      </div>
      {(diff.affectedLineIndices.length > 0 || diff.beatRange) && (
        <div className="redux-ai-activity-diff-meta">
          {diff.affectedLineIndices.length > 0 && (
            <span>
              {t("editorPanels.aiActivity.diff.affectedLines", {
                lines: diff.affectedLineIndices.map((index) => `#${index}`).join(", "),
              })}
            </span>
          )}
          {diff.beatRange && (
            <span>
              {t("editorPanels.aiActivity.diff.beatRange", {
                start: formatBeatNumber(diff.beatRange.start),
                end: formatBeatNumber(diff.beatRange.end),
              })}
            </span>
          )}
        </div>
      )}
      {visibleChanges.length > 0 && (
        <ul className="redux-ai-activity-change-list">
          {visibleChanges.map((change, index) => (
            <li key={`${change.kind}-${change.action}-${change.objectId ?? index}`}>
              <span className="redux-ai-activity-change-action" data-change-action={change.action}>
                {t(changeActionKeys[change.action])}
              </span>
              <span className="redux-ai-activity-change-kind" data-change-kind={change.kind}>
                {t(changeKindKeys[change.kind])}
              </span>
              {change.lineIndex !== undefined && (
                <span className="redux-ai-activity-change-line">#{change.lineIndex}</span>
              )}
              {change.fields && change.fields.length > 0 && (
                <code className="redux-ai-activity-change-fields">{change.fields.join(", ")}</code>
              )}
            </li>
          ))}
          {hiddenChanges > 0 && (
            <li className="redux-ai-activity-change-more">
              {t("editorPanels.aiActivity.diff.moreChanges", { count: hiddenChanges })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
