/**
 * The floating tool dock of the selected-event form.
 *
 * Sampling, stick-to-next, stick-to-previous, cut, and swap act on the event as
 * a whole, so they leave the field column and sit on one floating surface pinned
 * to the bottom of the inspector page. Cells stay pure text with compact
 * two-character labels divided by hairlines; complete action names stay in the
 * shared tooltip and accessible name. A narrow dock scrolls horizontally so no
 * cell ever drops its text.
 *
 * The dock owns only presentation; the cut long-press gesture, multiplier
 * prompt, chart edits, and refusal reporting remain with their owners.
 */
import { Fragment, useRef, useState, type ReactNode } from "react";
import { Divider } from "../../../../../design/components/divider/Divider.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FloatingToolButton } from "../../../../../design/components/floatingToolDock/FloatingToolButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Popconfirm } from "../../../../../design/components/popconfirm/Popconfirm.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { canCutEvent } from "../../../../../core/edit/events/eventTools.ts";
import { transformEvents } from "../../../../../core/edit/events/eventEdits.ts";
import type { JudgeLineEvent } from "../../../../../core/global/chart/chart.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import type { TempoGrid } from "../../../../../core/global/chart/editing/editGrid.ts";
import { startSamplingForEvent } from "../../sampling/samplingSession.ts";
import { t } from "../../../../../i18n/index.ts";
import { rememberCutDensity, runEventTool } from "./eventTools.ts";
import { FloatingToolDock } from "../../../../../design/components/floatingToolDock/FloatingToolDock.tsx";

/** Hold time after which the cut button opens the one-off multiplier prompt. */
const CUT_LONG_PRESS_MS = 500;

/** One dock cell; the id only keys the fragment that carries its divider. */
interface EventToolCell {
  id: string;
  button: ReactNode;
}

export interface EventToolDockProps {
  session: EditorSession;
  tempo: TempoGrid;
  eventType: string;
  event: JudgeLineEvent;
  /** Index of the selected event inside its track, used to frame a sample. */
  eventIndex: number;
  /** The line that owns the selected event; defaults to the session's line. */
  lineIndex?: number;
  /** Whether this event track has a workspace sampler. */
  samplingSupported: boolean;
  currentBeat: () => number;
  notify: (message: string, kind?: string) => void;
  reportError: (error: unknown) => void;
}

/** Renders the event tools as pure-text cells on one floating bottom-docked bar. */
export function EventToolDock({
  session,
  tempo,
  eventType,
  event,
  eventIndex,
  lineIndex,
  samplingSupported,
  currentBeat,
  notify,
  reportError,
}: EventToolDockProps) {
  const [cutAnchor, setCutAnchor] = useState<HTMLButtonElement | null>(null);
  const [cutOpen, setCutOpen] = useState(false);
  const [cutDensity, setCutDensity] = useState("");
  const cutDensityInputRef = useRef<HTMLInputElement | null>(null);
  const cutConfirmRef = useRef<HTMLButtonElement | null>(null);
  const pressAt = useRef<number | null>(null);
  // The click that follows a long press belongs to that press, not to a new
  // command, so the gesture marks itself here and the click consumes the mark.
  const longPressed = useRef(false);
  const cutDensityNumber = Number(cutDensity);
  const cutDensityIncomplete =
    !Number.isInteger(cutDensityNumber) || cutDensityNumber < 1 || cutDensityNumber > 16;

  /** Records when the cut button was pressed so a hold can be measured. */
  const beginPress = () => {
    pressAt.current = performance.now();
  };
  /** Opens the multiplier prompt after a hold; a short press is left to click. */
  const releasePress = () => {
    const started = pressAt.current;
    pressAt.current = null;
    if (started === null || performance.now() - started < CUT_LONG_PRESS_MS) {
      return;
    }
    longPressed.current = true;
    setCutDensity(String(session.cutDensity));
    setCutOpen(true);
    window.setTimeout(() => {
      longPressed.current = false;
    }, 0);
  };
  /** Drops a press that ended outside the button. */
  const cancelPress = () => {
    pressAt.current = null;
  };
  /**
   * Stores the typed multiplier for the rest of this run and cuts with it.
   *
   * The session starts with the Editor settings value; a prompt confirmation
   * replaces it until the next edit, so a repeated cut keeps the chosen density
   * instead of falling back to the setting.
   */
  const confirmCut = () => {
    const density = Number(cutDensity);
    if (!Number.isInteger(density) || density < 1 || density > 16) {
      reportValidationIssues(cutConfirmRef.current, [
        {
          control: cutDensityInputRef.current,
          message: t("editorPanels.inspector.event.cutDensityInvalid"),
        },
      ]);
      return;
    }
    setCutOpen(false);
    rememberCutDensity(session, density);
    runEventTool(session, tempo, "cut", notify, currentBeat(), { density });
  };
  /** Runs the cut with the session's stored multiplier. */
  const cutWithSessionDensity = () => runEventTool(session, tempo, "cut", notify, currentBeat());
  /** Exchanges the event's two values while reporting a refused edit. */
  const swapValues = () => {
    try {
      transformEvents(session, t("editorPanels.inspector.event.swapLabel"), (current) => ({
        ...current,
        start: current.end,
        end: current.start,
      }));
    } catch (error) {
      reportError(error);
    }
  };

  const cells: EventToolCell[] = [];
  if (samplingSupported) {
    cells.push({
      id: "sample",
      button: (
        <FloatingToolButton
          label={t("editorPanels.sampling.entryShort")}
          description={t("editorPanels.sampling.entryTooltip")}
          data-tip-desc={t("editorPanels.sampling.entryHint")}
          onClick={() =>
            startSamplingForEvent(session, {
              lineIndex: lineIndex ?? session.lineIndex,
              eventType,
              eventIndex,
              eventId: event.id,
              eventLayer: session.eventLayer,
            })
          }
        />
      ),
    });
  }
  cells.push({
    id: "stick",
    button: (
      <FloatingToolButton
        label={t("editorPanels.inspector.event.stickNextShort")}
        description={t("editorPanels.inspector.event.stickNextTooltip")}
        data-tip-desc={t("editorPanels.inspector.event.stickNextHint")}
        onClick={() => runEventTool(session, tempo, "stickNext", notify, currentBeat())}
      />
    ),
  });
  cells.push({
    id: "stickPrevious",
    button: (
      <FloatingToolButton
        label={t("editorPanels.inspector.event.stickPreviousShort")}
        description={t("editorPanels.inspector.event.stickPreviousTooltip")}
        data-tip-desc={t("editorPanels.inspector.event.stickPreviousHint")}
        onClick={() => runEventTool(session, tempo, "stickPrevious", notify, currentBeat())}
      />
    ),
  });
  cells.push({
    id: "cut",
    button: (
      <FloatingToolButton
        ref={setCutAnchor}
        label={t("editorPanels.inspector.event.cutShort")}
        description={t("editorPanels.inspector.event.cutTooltip")}
        disabled={!canCutEvent(eventType, event)}
        data-tip-desc={t("editorPanels.inspector.event.cutHint")}
        onPointerDown={beginPress}
        onPointerUp={releasePress}
        onPointerLeave={cancelPress}
        onPointerCancel={cancelPress}
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          cutWithSessionDensity();
        }}
      />
    ),
  });
  cells.push({
    id: "swap",
    button: (
      <FloatingToolButton
        label={t("editorPanels.inspector.event.swapShort")}
        description={t("editorPanels.inspector.event.swapTooltip")}
        data-tip-desc={t("editorPanels.inspector.event.swapHint")}
        onClick={swapValues}
      />
    ),
  });

  return (
    <>
      <FloatingToolDock
        className="event-tool-dock"
        ariaLabel={t("editorPanels.inspector.event.tools")}
      >
        {cells.map((cell, index) => (
          <Fragment key={cell.id}>
            {index > 0 && <Divider axis="y" />}
            {cell.button}
          </Fragment>
        ))}
      </FloatingToolDock>
      <Popconfirm
        open={cutOpen}
        anchor={cutAnchor}
        className="event-cut-density"
        title={t("editorPanels.inspector.event.cutDensityTitle")}
        description={t("editorPanels.inspector.event.cutDensityDescription")}
        confirmLabel={t("editorPanels.inspector.event.cutEvent")}
        confirmRef={cutConfirmRef}
        confirmIncomplete={cutDensityIncomplete}
        destructive
        onCancel={() => setCutOpen(false)}
        onConfirm={confirmCut}
      >
        <FieldRow
          layout="inline"
          density="compact"
          htmlFor="event-cut-density"
          label={t("editorPanels.inspector.event.cutDensityLabel")}
          control={
            <Input
              ref={cutDensityInputRef}
              id="event-cut-density"
              type="number"
              min={1}
              max={16}
              step={1}
              value={cutDensity}
              data-autofocus
              onChange={(input) => setCutDensity(input.currentTarget.value)}
              onFocus={(input) => input.currentTarget.select()}
            />
          }
        />
      </Popconfirm>
    </>
  );
}
