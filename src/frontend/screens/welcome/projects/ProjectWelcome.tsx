/**
 * Borderless welcome panel for the home project's detail column.
 *
 * It fills the column while no chart is selected with a time-of-day greeting,
 * the project's running totals, and a heatmap of committed chart editing
 * activity. The heatmap stays local to this installation and uses the
 * same note, event, and editing-time ledger as the totals above it.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import {
  localChartingDateKey,
  readLocalChartingActivity,
  readLocalChartingStats,
  subscribeLocalChartingStats,
  type DailyChartingActivity,
} from "../../../platform/localChartingStats.ts";
import type { ProjectEntry } from "./projectEntries.ts";
import { formatChartingTime, formatCount } from "./projectFormat.ts";
import { classifyActivityLevels } from "./activityHeatmap.ts";

const HEATMAP_DAY_COUNT = 91;

/** Time-of-day greeting shown above the project totals. */
const TIME_GREETINGS = {
  morning: "workspace.welcome.project.welcome.morning",
  afternoon: "workspace.welcome.project.welcome.afternoon",
  evening: "workspace.welcome.project.welcome.evening",
  late: "workspace.welcome.project.welcome.late",
} as const;

const WELCOME_GREETING_TRANSITION_MS = 720;

/** Resolve the current local hour to the matching greeting. */
function timeSlot(hour: number): keyof typeof TIME_GREETINGS {
  if (hour < 5) {
    return "late";
  }
  if (hour < 12) {
    return "morning";
  }
  if (hour < 18) {
    return "afternoon";
  }
  return "evening";
}

/** Renderable time and date content for the welcome greeting. */
interface WelcomeMoment {
  key: string;
  dateLabel: string;
  night: boolean;
  slotName: keyof typeof TIME_GREETINGS;
}

/** Build the greeting content for a local time and language. */
function buildWelcomeMoment(date: Date, language: string, hour = date.getHours()): WelcomeMoment {
  const slotName = timeSlot(hour);
  const dateLabel = new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    weekday: "short",
    month: "long",
    day: "numeric",
  }).format(date);
  return {
    key: `${language}:${slotName}:${dateLabel}`,
    dateLabel,
    night: slotName === "evening" || slotName === "late",
    slotName,
  };
}

/** Totals shown in the welcome panel's stat grid. */
interface ProjectTotals {
  charts: number;
  notes: number;
  events: number;
  editing: number;
}

/** One rendered day in the local editing activity heatmap. */
interface ActivityDay {
  key: string;
  label: string;
  score: number;
  level: number;
  today: boolean;
  future: boolean;
  activity: DailyChartingActivity;
}

/** One month marker aligned to the first day of its heatmap column. */
interface ActivityMonthLabel {
  column: number;
  key: string;
  label: string;
}

/** Convert a day's editing counters into one balanced heatmap intensity. */
function activityScore(activity: DailyChartingActivity): number {
  return activity.notes + activity.events + Math.ceil(activity.seconds / 60);
}

function buildActivityDays(
  now: Date,
  activity: Record<string, DailyChartingActivity>,
  language: string,
): ActivityDay[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 6 - weekEnd.getDay());
  const firstDay = new Date(weekEnd);
  firstDay.setDate(firstDay.getDate() - HEATMAP_DAY_COUNT + 1);
  const dates = Array.from({ length: HEATMAP_DAY_COUNT }, (_, index) => {
    const date = new Date(firstDay);
    date.setDate(firstDay.getDate() + index);
    return date;
  });
  const scores = dates.map((date) => {
    if (date > today) {
      return 0;
    }
    return activityScore(
      activity[localChartingDateKey(date)] ?? { notes: 0, events: 0, seconds: 0 },
    );
  });
  const levels = classifyActivityLevels(scores);
  const formatter = new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  return dates.map((date, index): ActivityDay => {
    const key = localChartingDateKey(date);
    const future = date > today;
    const dayActivity = future
      ? { notes: 0, events: 0, seconds: 0 }
      : (activity[key] ?? { notes: 0, events: 0, seconds: 0 });
    const score = scores[index] ?? 0;
    return {
      key,
      label: formatter.format(date),
      score,
      level: levels[index] ?? 0,
      today: key === localChartingDateKey(today),
      future,
      activity: dayActivity,
    };
  });
}

/** Weekday labels shown on alternating heatmap rows. */
function weekdayLabels(language: string): string[] {
  const formatter = new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    weekday: "short",
  });
  const sunday = new Date(2023, 0, 1);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(sunday);
    date.setDate(sunday.getDate() + index);
    return formatter.format(date);
  });
}

/** Return one month label for each month boundary in the heatmap. */
function activityMonthLabels(days: readonly ActivityDay[], language: string): ActivityMonthLabel[] {
  const formatter = new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    month: "short",
  });
  return days.flatMap((day, index) => {
    if (day.key.slice(-2) !== "01") {
      return [];
    }
    const [year, month, date] = day.key.split("-").map(Number);
    return [
      {
        column: Math.floor(index / 7),
        key: day.key,
        label: formatter.format(new Date(year, month - 1, date)),
      },
    ];
  });
}

/** Borderless welcome, statistics, and daily editing activity panel. */
export function ProjectWelcome({
  entries,
  loading,
}: {
  /** Every stored entry; search filtering never changes these totals. */
  entries: readonly ProjectEntry[];
  /** The first project read is still in flight. */
  loading: boolean;
}) {
  const { t, language } = useTranslation();
  const panelId = useId();
  const [now, setNow] = useState(() => new Date());
  const [localStats, setLocalStats] = useState(readLocalChartingStats);
  const [localActivity, setLocalActivity] = useState(readLocalChartingActivity);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const refresh = () => {
      setLocalStats(readLocalChartingStats());
      setLocalActivity(readLocalChartingActivity());
    };
    const unsubscribe = subscribeLocalChartingStats(refresh);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "redux.localChartingStats" || event.key === "redux.localChartingActivity") {
        refresh();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const totals = useMemo<ProjectTotals>(
    () => ({
      charts: entries.length,
      notes: localStats.notes,
      events: localStats.events,
      editing: localStats.seconds,
    }),
    [entries.length, localStats],
  );
  const pending = loading && entries.length === 0;
  const targetMoment = useMemo(() => buildWelcomeMoment(now, language), [language, now]);
  const [welcomeMoment, setWelcomeMoment] = useState(targetMoment);
  const [incomingMoment, setIncomingMoment] = useState<WelcomeMoment | null>(null);
  useEffect(() => {
    if (welcomeMoment.key === targetMoment.key) {
      return;
    }
    const startTimer = window.setTimeout(() => setIncomingMoment(targetMoment), 0);
    const swapTimer = window.setTimeout(() => {
      setWelcomeMoment(targetMoment);
      setIncomingMoment(null);
    }, WELCOME_GREETING_TRANSITION_MS);
    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(swapTimer);
    };
  }, [targetMoment, welcomeMoment.key]);
  const activityDays = useMemo(
    () => buildActivityDays(now, localActivity, language),
    [language, localActivity, now],
  );
  const weekdayNames = useMemo(() => weekdayLabels(language), [language]);
  const monthLabels = useMemo(
    () => activityMonthLabels(activityDays, language),
    [activityDays, language],
  );
  const value = (text: string) => (pending ? "…" : text);
  const renderWelcomeMoment = (moment: WelcomeMoment, className: string, hidden = false) => (
    <span
      aria-hidden={hidden || undefined}
      className={`redux-project-welcome-eyebrow-layer ${className}`}
    >
      <Icon name={moment.night ? "moon" : "sun"} size={14} />
      <span>{t(TIME_GREETINGS[moment.slotName])}</span>
      <span className="redux-project-welcome-dot" aria-hidden="true" />
      <span>{moment.dateLabel}</span>
    </span>
  );

  return (
    <aside className="redux-project-detail redux-project-welcome" aria-labelledby={panelId}>
      <div className="redux-project-welcome-inner">
        <header className="redux-project-welcome-head">
          <p className="redux-project-welcome-eyebrow" id={panelId} aria-live="polite">
            {incomingMoment
              ? [
                  renderWelcomeMoment(welcomeMoment, "redux-project-welcome-eyebrow-layer-out"),
                  renderWelcomeMoment(
                    incomingMoment,
                    "redux-project-welcome-eyebrow-layer-in",
                    true,
                  ),
                ]
              : renderWelcomeMoment(welcomeMoment, "redux-project-welcome-eyebrow-layer-static")}
          </p>
        </header>
        <dl
          className="redux-project-welcome-stats"
          data-pending={pending ? "true" : undefined}
          aria-busy={pending || undefined}
        >
          <div>
            <dt>{t("workspace.welcome.project.stats.charts")}</dt>
            <dd>{value(formatCount(totals.charts, language))}</dd>
          </div>
          <div>
            <dt>{t("workspace.welcome.project.stats.notes")}</dt>
            <dd>{value(formatCount(totals.notes, language))}</dd>
          </div>
          <div>
            <dt>{t("workspace.welcome.project.stats.events")}</dt>
            <dd>{value(formatCount(totals.events, language))}</dd>
          </div>
          <div>
            <dt>{t("workspace.welcome.project.stats.duration")}</dt>
            <dd className="redux-project-welcome-stat-duration">
              {value(formatChartingTime(totals.editing))}
            </dd>
          </div>
        </dl>
        <section
          className="redux-project-welcome-activity"
          aria-label={t("workspace.welcome.project.activity.title")}
        >
          <div className="redux-project-welcome-activity-body">
            <div className="redux-project-welcome-activity-weekdays" aria-hidden="true">
              {weekdayNames.map((label, index) => (
                <span key={label}>{index % 2 === 1 ? label : ""}</span>
              ))}
            </div>
            <div className="redux-project-welcome-activity-months" aria-hidden="true">
              {monthLabels.map((month) => (
                <span key={month.key} style={{ gridColumn: month.column + 1 }}>
                  {month.label}
                </span>
              ))}
            </div>
            <div className="redux-project-welcome-activity-grid" role="list">
              {activityDays
                .filter((day) => !day.future)
                .map((day) => (
                  <span
                    className="redux-project-welcome-activity-cell"
                    data-level={day.level}
                    data-today={day.today ? "true" : undefined}
                    key={day.key}
                    role="listitem"
                    data-tip-title={t("workspace.welcome.project.activity.day", {
                      date: day.label,
                      notes: day.activity.notes,
                      events: day.activity.events,
                      minutes: Math.floor(day.activity.seconds / 60),
                    })}
                    aria-label={t("workspace.welcome.project.activity.day", {
                      date: day.label,
                      notes: day.activity.notes,
                      events: day.activity.events,
                      minutes: Math.floor(day.activity.seconds / 60),
                    })}
                  />
                ))}
            </div>
          </div>
          <div className="redux-project-welcome-activity-legend" aria-hidden="true">
            <span>{t("workspace.welcome.project.activity.less")}</span>
            <span className="redux-project-welcome-activity-cell" data-level="0" />
            <span className="redux-project-welcome-activity-cell" data-level="1" />
            <span className="redux-project-welcome-activity-cell" data-level="2" />
            <span className="redux-project-welcome-activity-cell" data-level="3" />
            <span className="redux-project-welcome-activity-cell" data-level="4" />
            <span>{t("workspace.welcome.project.activity.more")}</span>
          </div>
        </section>
      </div>
    </aside>
  );
}
