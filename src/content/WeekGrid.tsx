import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarEvent, DurationMinutes, SelectedSlot } from '../shared/types';
import {
  computeDraggedMinuteRange,
  makeLocalTimestamp,
  minutesFromDayStart,
  type WeekDayColumn,
} from '../shared/week';
import {
  formatDurationLabel,
  formatShortTimeRange,
  formatTimeRange,
} from '../shared/formatter';
import { formatTimezoneAbbrev, getLocalTimezone } from '../shared/timezones';

const START_HOUR = 6;
const END_HOUR = 22;
const MIN_MINUTE = START_HOUR * 60;
const MAX_MINUTE = END_HOUR * 60;
const TOTAL_HOURS = END_HOUR - START_HOUR;
const HOUR_HEIGHT = 48; // px per hour
const GRID_HEIGHT = TOTAL_HOURS * HOUR_HEIGHT;
const GUTTER_WIDTH = 48;
const DRAG_THRESHOLD_PX = 5;

interface WeekGridProps {
  columns: WeekDayColumn[];
  events: CalendarEvent[];
  selectedSlots: SelectedSlot[];
  durationMinutes: DurationMinutes;
  workStartHour: number;
  workEndHour: number;
  onAddSlot: (slot: SelectedSlot) => void;
  onRemoveSlot: (slot: SelectedSlot) => void;
}

interface LayoutEvent {
  event: CalendarEvent;
  topPx: number;
  heightPx: number;
  colIdx: number;
  colCount: number;
}

interface DragPreview {
  dayIdx: number;
  startMs: number;
  endMs: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function darkenHex(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#1e3a8a';
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * 0.55));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * 0.55));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * 0.55));
  return `rgb(${r}, ${g}, ${b})`;
}

function layoutDayEvents(dayEvents: CalendarEvent[], dayStartMs: number): LayoutEvent[] {
  const timed = dayEvents
    .filter((e) => !e.allDay)
    .map((event) => {
      const startMin = Math.max(MIN_MINUTE, minutesFromDayStart(event.startMs, dayStartMs));
      const endMin = Math.min(MAX_MINUTE, minutesFromDayStart(event.endMs, dayStartMs));
      return { event, startMin, endMin };
    })
    .filter((x) => x.endMin > x.startMin)
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const result: LayoutEvent[] = [];
  let cluster: typeof timed = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const placed: Array<{ item: (typeof timed)[number]; colIdx: number }> = [];

    for (const item of cluster) {
      let colIdx = colEnds.findIndex((end) => end <= item.startMin);
      if (colIdx === -1) {
        colIdx = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[colIdx] = item.endMin;
      }
      placed.push({ item, colIdx });
    }

    const colCount = Math.max(1, colEnds.length);
    for (const { item, colIdx } of placed) {
      const topPx = ((item.startMin - MIN_MINUTE) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(16, ((item.endMin - item.startMin) / 60) * HOUR_HEIGHT - 1);
      result.push({
        event: item.event,
        topPx,
        heightPx,
        colIdx,
        colCount,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of timed) {
    if (cluster.length === 0 || item.startMin < clusterEnd) {
      cluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      flushCluster();
      cluster.push(item);
      clusterEnd = item.endMin;
    }
  }
  flushCluster();

  return result;
}

function formatHourLabel(hour24: number): string {
  if (hour24 === 0) return '12a';
  if (hour24 < 12) return `${hour24}a`;
  if (hour24 === 12) return '12p';
  return `${hour24 - 12}p`;
}

function minutesToSlot(dayStartMs: number, startMin: number, endMin: number): SelectedSlot {
  const startH = Math.floor(startMin / 60);
  const startM = startMin % 60;
  const endH = Math.floor(endMin / 60);
  const endM = endMin % 60;
  return {
    startMs: makeLocalTimestamp(dayStartMs, startH, startM),
    endMs: makeLocalTimestamp(dayStartMs, endH, endM),
  };
}

export const WeekGrid: React.FC<WeekGridProps> = ({
  columns,
  events,
  selectedSlots,
  durationMinutes,
  workStartHour,
  workEndHour,
  onAddSlot,
  onRemoveSlot,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ dayIdx: number; startMs: number; endMs: number } | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // Auto-scroll to ~8:00 AM on first render
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = Math.max(0, (8 - START_HOUR) * HOUR_HEIGHT - 8);
    }
  }, []);

  // Update "now" red line every minute
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Cleanup any active drag listeners on unmount
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const gridTemplateColumns = `${GUTTER_WIDTH}px repeat(${columns.length}, minmax(0, 1fr))`;

  // Group events per column
  const eventsByDay = useMemo(() => {
    return columns.map((col) => {
      const dayEvs = events.filter((ev) => ev.endMs > col.dayStartMs && ev.startMs < col.dayEndMs);
      return {
        allDay: dayEvs.filter((e) => e.allDay),
        timed: layoutDayEvents(dayEvs, col.dayStartMs),
      };
    });
  }, [columns, events]);

  const hasAnyAllDay = eventsByDay.some((d) => d.allDay.length > 0);
  const snapStep = durationMinutes === 15 || durationMinutes === 45 ? 15 : 30;

  const clientYToRawMinutes = (clientY: number, rect: DOMRect): number => {
    const relY = Math.max(0, Math.min(GRID_HEIGHT, clientY - rect.top));
    return MIN_MINUTE + (relY / HOUR_HEIGHT) * 60;
  };

  const computeSingleClickSlot = (
    col: WeekDayColumn,
    clientY: number,
    rect: DOMRect
  ): { slot: SelectedSlot; anchorStartMin: number } => {
    const rawMinutes = clientYToRawMinutes(clientY, rect);
    const snapped = Math.floor(rawMinutes / snapStep) * snapStep;
    const anchorStartMin = Math.max(MIN_MINUTE, Math.min(MAX_MINUTE - snapStep, snapped));
    const clampedSingleStart = Math.max(
      MIN_MINUTE,
      Math.min(MAX_MINUTE - durationMinutes, snapped)
    );
    const slot = minutesToSlot(col.dayStartMs, clampedSingleStart, clampedSingleStart + durationMinutes);
    return { slot, anchorStartMin };
  };

  const handleColumnMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    col: WeekDayColumn,
    dayIdx: number
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();

    dragCleanupRef.current?.();

    const colEl = e.currentTarget;
    const startClientY = e.clientY;
    const initialRect = colEl.getBoundingClientRect();
    const { slot: singleClickSlot, anchorStartMin } = computeSingleClickSlot(
      col,
      startClientY,
      initialRect
    );

    let hasDragged = false;
    let latestSlot: SelectedSlot = singleClickSlot;

    setHoverSlot(null);
    setDragPreview({ dayIdx, ...singleClickSlot });

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown, true);
      dragCleanupRef.current = null;
    };

    const onMove = (moveEvent: MouseEvent) => {
      if (!hasDragged && Math.abs(moveEvent.clientY - startClientY) >= DRAG_THRESHOLD_PX) {
        hasDragged = true;
      }

      if (!hasDragged) {
        latestSlot = singleClickSlot;
        setDragPreview({ dayIdx, ...singleClickSlot });
        return;
      }

      const rect = colEl.getBoundingClientRect();
      const pointerRawMin = clientYToRawMinutes(moveEvent.clientY, rect);
      const { startMin, endMin } = computeDraggedMinuteRange({
        anchorStartMin,
        pointerRawMin,
        snapStep,
        minMinute: MIN_MINUTE,
        maxMinute: MAX_MINUTE,
      });

      latestSlot = minutesToSlot(col.dayStartMs, startMin, endMin);
      setDragPreview({ dayIdx, ...latestSlot });
    };

    const onUp = () => {
      cleanup();
      setDragPreview(null);
      onAddSlot(latestSlot);
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        keyEvent.stopPropagation();
        cleanup();
        setDragPreview(null);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown, true);
  };

  const hours = useMemo(
    () => Array.from({ length: TOTAL_HOURS }, (_, i) => START_HOUR + i),
    []
  );

  const localTz = useMemo(() => getLocalTimezone(), []);

  const shortLocalTz = useMemo(
    () => formatTimezoneAbbrev(columns[0]?.dayStartMs ?? Date.now(), localTz),
    [localTz, columns]
  );

  return (
    <div className="kal-grid-shell">
      {/* Day column headers */}
      <div className="kal-day-headers" style={{ gridTemplateColumns }}>
        <div className="kal-gutter-header" title={`Grid times in local timezone (${localTz})`}>
          {shortLocalTz}
        </div>
        {columns.map((col) => (
          <div key={col.dateKey} className={`kal-day-header ${col.isToday ? 'today' : ''}`}>
            <span className="kal-day-name">{col.weekdayShort}</span>
            <span className="kal-day-num">{col.dayNumber}</span>
          </div>
        ))}
      </div>

      {/* All-day row (only shown when at least one all-day event exists) */}
      {hasAnyAllDay && (
        <div className="kal-allday-row" style={{ gridTemplateColumns }}>
          <div className="kal-gutter-header">All day</div>
          {columns.map((col, idx) => (
            <div key={col.dateKey} className="kal-allday-cell">
              {eventsByDay[idx].allDay.slice(0, 3).map((ev) => (
                <div
                  key={ev.id}
                  className="kal-allday-chip"
                  style={{ backgroundColor: ev.color }}
                  title={`${ev.summary} (${ev.calendarName} · ${ev.accountEmail})`}
                >
                  {ev.summary}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Scrollable time grid */}
      <div
        className="kal-grid-scroll"
        ref={scrollRef}
        onMouseLeave={() => setHoverSlot(null)}
      >
        <div className="kal-grid-body" style={{ gridTemplateColumns, height: GRID_HEIGHT }}>
          {/* Time gutter */}
          <div className="kal-time-gutter" style={{ height: GRID_HEIGHT }}>
            {hours.map((h) => (
              <div
                key={h}
                className="kal-time-label"
                style={{ top: (h - START_HOUR) * HOUR_HEIGHT }}
              >
                {h === START_HOUR ? '' : formatHourLabel(h)}
              </div>
            ))}
          </div>

          {/* Day columns */}
          {columns.map((col, dayIdx) => {
            const daySlots = selectedSlots.filter(
              (s) => s.startMs >= col.dayStartMs && s.startMs < col.dayEndMs
            );

            const nowMinutes = col.isToday ? minutesFromDayStart(nowMs, col.dayStartMs) : -1;
            const showNowLine =
              col.isToday && nowMinutes >= MIN_MINUTE && nowMinutes <= MAX_MINUTE;

            const preWorkHeight = Math.max(0, (workStartHour - START_HOUR) * HOUR_HEIGHT);
            const postWorkTop = Math.max(0, (workEndHour - START_HOUR) * HOUR_HEIGHT);
            const postWorkHeight = Math.max(0, (END_HOUR - workEndHour) * HOUR_HEIGHT);

            return (
              <div
                key={col.dateKey}
                className="kal-day-col"
                style={{ height: GRID_HEIGHT }}
                onMouseMove={(e) => {
                  if (dragPreview) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const { slot } = computeSingleClickSlot(col, e.clientY, rect);
                  setHoverSlot({ dayIdx, ...slot });
                }}
                onMouseDown={(e) => handleColumnMouseDown(e, col, dayIdx)}
              >
                {/* Non-working hours subtle shading */}
                {preWorkHeight > 0 && (
                  <div className="kal-offhours" style={{ top: 0, height: preWorkHeight }} />
                )}
                {postWorkHeight > 0 && (
                  <div
                    className="kal-offhours"
                    style={{ top: postWorkTop, height: postWorkHeight }}
                  />
                )}

                {/* Horizontal hour & half-hour grid lines */}
                {hours.map((h) => (
                  <React.Fragment key={h}>
                    <div
                      className="kal-hour-line"
                      style={{ top: (h - START_HOUR) * HOUR_HEIGHT }}
                    />
                    <div
                      className="kal-halfhour-line"
                      style={{ top: (h - START_HOUR) * HOUR_HEIGHT + HOUR_HEIGHT / 2 }}
                    />
                  </React.Fragment>
                ))}

                {/* Existing Google Calendar events */}
                {eventsByDay[dayIdx].timed.map(({ event, topPx, heightPx, colIdx, colCount }) => {
                  const widthPct = 100 / colCount;
                  const leftPct = colIdx * widthPct;
                  const timeTip = formatTimeRange(event.startMs, event.endMs, localTz);
                  return (
                    <div
                      key={event.id}
                      className="kal-event"
                      style={{
                        top: topPx,
                        height: heightPx,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        backgroundColor: hexToRgba(event.color, 0.14),
                        borderLeftColor: event.color,
                        color: darkenHex(event.color),
                      }}
                      title={`${event.summary}\n${timeTip}\nCalendar: ${event.calendarName} (${event.accountEmail})\n(Click or drag to still propose a slot here)`}
                    >
                      <div className="kal-event-title">{event.summary}</div>
                      {heightPx >= 30 && (
                        <div className="kal-event-time">
                          {new Date(event.startMs).toLocaleTimeString('en-US', {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Hover ghost preview (hidden while dragging) */}
                {!dragPreview && hoverSlot && hoverSlot.dayIdx === dayIdx && (
                  <div
                    className="kal-hover-slot"
                    style={{
                      top:
                        ((minutesFromDayStart(hoverSlot.startMs, col.dayStartMs) - MIN_MINUTE) /
                          60) *
                        HOUR_HEIGHT,
                      height: Math.max(18, (durationMinutes / 60) * HOUR_HEIGHT - 2),
                    }}
                  >
                    + {formatShortTimeRange(hoverSlot.startMs, hoverSlot.endMs, localTz)}
                  </div>
                )}

                {/* Active click-and-drag preview */}
                {dragPreview && dragPreview.dayIdx === dayIdx && (() => {
                  const startMin = minutesFromDayStart(dragPreview.startMs, col.dayStartMs);
                  const durMin = Math.round((dragPreview.endMs - dragPreview.startMs) / 60_000);
                  const topPx = ((startMin - MIN_MINUTE) / 60) * HOUR_HEIGHT;
                  const heightPx = Math.max(18, (durMin / 60) * HOUR_HEIGHT - 2);
                  const rangeLabel = formatShortTimeRange(
                    dragPreview.startMs,
                    dragPreview.endMs,
                    localTz
                  );
                  const durLabel = formatDurationLabel(durMin);
                  return (
                    <div
                      className="kal-drag-slot"
                      style={{ top: topPx, height: heightPx }}
                    >
                      <div className="kal-drag-label">{rangeLabel}</div>
                      {heightPx >= 36 && <div className="kal-drag-dur">{durLabel}</div>}
                    </div>
                  );
                })()}

                {/* User's selected (auto-merged) proposed ranges */}
                {daySlots.map((slot) => {
                  const startMin = minutesFromDayStart(slot.startMs, col.dayStartMs);
                  const durMin = Math.round((slot.endMs - slot.startMs) / 60_000);
                  const topPx = ((startMin - MIN_MINUTE) / 60) * HOUR_HEIGHT;
                  const heightPx = Math.max(18, (durMin / 60) * HOUR_HEIGHT - 2);
                  const rangeLabel = formatShortTimeRange(slot.startMs, slot.endMs, localTz);
                  const durLabel = formatDurationLabel(durMin);

                  return (
                    <div
                      key={`${slot.startMs}-${slot.endMs}`}
                      className="kal-selected-slot"
                      style={{ top: topPx, height: heightPx }}
                      title={`${rangeLabel} (${durLabel}) — Click to remove`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveSlot(slot);
                      }}
                    >
                      <div className="kal-selected-content">
                        <span className="kal-selected-label">✓ {rangeLabel}</span>
                        {heightPx >= 36 && (
                          <span className="kal-selected-dur">{durLabel}</span>
                        )}
                      </div>
                      <span className="kal-selected-remove">×</span>
                    </div>
                  );
                })}

                {/* Current time red indicator */}
                {showNowLine && (
                  <div
                    className="kal-now-line"
                    style={{ top: ((nowMinutes - MIN_MINUTE) / 60) * HOUR_HEIGHT }}
                  >
                    <div className="kal-now-dot" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
