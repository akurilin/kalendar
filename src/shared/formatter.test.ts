import { describe, expect, it } from 'vitest';
import {
  formatDurationLabel,
  formatShortTimeRange,
  formatSlots,
  formatTimeRange,
  mergeContiguousSlots,
} from './formatter';
import { computeDraggedMinuteRange } from './week';

describe('mergeContiguousSlots', () => {
  it('merges adjacent and overlapping slots in chronological order', () => {
    const t1 = Date.parse('2026-12-07T15:30:00Z'); // 10:30 EST
    const t2 = Date.parse('2026-12-07T16:00:00Z'); // 11:00 EST
    const t3 = Date.parse('2026-12-07T16:30:00Z'); // 11:30 EST
    const t4 = Date.parse('2026-12-07T18:00:00Z'); // 13:00 EST
    const t5 = Date.parse('2026-12-07T18:30:00Z'); // 13:30 EST

    const merged = mergeContiguousSlots([
      { startMs: t4, endMs: t5 },
      { startMs: t2, endMs: t3 },
      { startMs: t1, endMs: t2 },
    ]);

    expect(merged).toEqual([
      { startMs: t1, endMs: t3 },
      { startMs: t4, endMs: t5 },
    ]);
  });
});

describe('formatTimeRange & DST handling', () => {
  it('formats generic ET label and drops redundant am/pm + :00', () => {
    const start = Date.parse('2026-12-07T15:30:00Z'); // 10:30am ET
    const end = Date.parse('2026-12-07T16:00:00Z'); // 11:00am ET
    expect(formatTimeRange(start, end, 'America/New_York')).toBe('10:30–11am ET');
  });

  it('keeps both am and pm when crossing noon', () => {
    const start = Date.parse('2026-12-07T16:30:00Z'); // 11:30am ET
    const end = Date.parse('2026-12-07T17:30:00Z'); // 12:30pm ET
    expect(formatTimeRange(start, end, 'America/New_York')).toBe('11:30am–12:30pm ET');
  });

  it('converts hours accurately across spring DST while keeping generic ET label', () => {
    // 2026 US DST starts Sunday, March 8, 2026
    const beforeDst = Date.parse('2026-03-06T15:30:00Z'); // Fri Mar 6 -> 10:30am (UTC-5)
    const beforeDstEnd = Date.parse('2026-03-06T16:00:00Z');
    const afterDst = Date.parse('2026-03-09T14:30:00Z'); // Mon Mar 9 -> 10:30am (UTC-4)
    const afterDstEnd = Date.parse('2026-03-09T15:00:00Z');

    expect(formatTimeRange(beforeDst, beforeDstEnd, 'America/New_York')).toBe('10:30–11am ET');
    expect(formatTimeRange(afterDst, afterDstEnd, 'America/New_York')).toBe('10:30–11am ET');
    // Same UTC time (14:30Z) before DST would be 9:30am ET, confirming offset shifted
    expect(
      formatTimeRange(
        Date.parse('2026-03-06T14:30:00Z'),
        Date.parse('2026-03-06T15:00:00Z'),
        'America/New_York'
      )
    ).toBe('9:30–10am ET');
  });
});

describe('formatSlots', () => {
  it('formats dual timezones (ET + PT) cleanly in bullets mode', () => {
    const out = formatSlots(
      [
        {
          startMs: Date.parse('2026-12-07T15:30:00Z'), // Mon 10:30am ET / 7:30am PT
          endMs: Date.parse('2026-12-07T16:00:00Z'),
        },
        {
          startMs: Date.parse('2026-12-07T16:00:00Z'), // contiguous -> merges to 10:30–11:30am
          endMs: Date.parse('2026-12-07T16:30:00Z'),
        },
        {
          startMs: Date.parse('2026-12-09T20:00:00Z'), // Wed 3–3:30pm ET / 12–12:30pm PT
          endMs: Date.parse('2026-12-09T20:30:00Z'),
        },
      ],
      {
        primaryTz: 'America/New_York',
        secondaryTz: 'America/Los_Angeles',
        style: 'bullets',
      }
    );

    expect(out).toBe(
      [
        '- Mon, Dec 7: 10:30–11:30am ET (7:30–8:30am PT)',
        '- Wed, Dec 9: 3–3:30pm ET (12–12:30pm PT)',
      ].join('\n')
    );
  });

  it('groups days with identical time slots in grouped mode', () => {
    const out = formatSlots(
      [
        {
          startMs: Date.parse('2026-12-07T15:30:00Z'), // Mon 10:30-11am ET
          endMs: Date.parse('2026-12-07T16:00:00Z'),
        },
        {
          startMs: Date.parse('2026-12-08T15:30:00Z'), // Tue 10:30-11am ET
          endMs: Date.parse('2026-12-08T16:00:00Z'),
        },
        {
          startMs: Date.parse('2026-12-09T20:00:00Z'), // Wed 3-3:30pm ET
          endMs: Date.parse('2026-12-09T20:30:00Z'),
        },
      ],
      {
        primaryTz: 'America/New_York',
        secondaryTz: 'America/Los_Angeles',
        style: 'grouped',
      }
    );

    expect(out).toBe(
      [
        '- Mon/Tue (Dec 7, 8): 10:30–11am ET (7:30–8am PT)',
        '- Wed, Dec 9: 3–3:30pm ET (12–12:30pm PT)',
      ].join('\n')
    );
  });

  it('annotates weekday when secondary timezone crosses midnight', () => {
    const out = formatSlots(
      [
        {
          // Mon Dec 7 8:00-8:30pm ET = Tue Dec 8 1:00-1:30am GMT
          startMs: Date.parse('2026-12-08T01:00:00Z'),
          endMs: Date.parse('2026-12-08T01:30:00Z'),
        },
      ],
      {
        primaryTz: 'America/New_York',
        secondaryTz: 'Europe/London',
        style: 'bullets',
      }
    );

    expect(out).toBe('- Mon, Dec 7: 8–8:30pm ET (1–1:30am GMT Tue)');
  });
});

describe('grid drag range helpers', () => {
  it('computes snapped ranges when dragging downward and upward', () => {
    // Dragging down from 10:00 (600) to 11:45 (705) with 30m snap -> 10:00–12:00 (600..720)
    expect(
      computeDraggedMinuteRange({
        anchorStartMin: 600,
        pointerRawMin: 705,
        snapStep: 30,
        minMinute: 360,
        maxMinute: 1320,
      })
    ).toEqual({ startMin: 600, endMin: 720 });

    // Dragging upward from 11:30 cell (690) to 10:05 (605) with 30m snap -> 10:00–12:00 (600..720)
    expect(
      computeDraggedMinuteRange({
        anchorStartMin: 690,
        pointerRawMin: 605,
        snapStep: 30,
        minMinute: 360,
        maxMinute: 1320,
      })
    ).toEqual({ startMin: 600, endMin: 720 });
  });

  it('formats concise range labels and durations for grid blocks', () => {
    const start = Date.parse('2026-12-07T15:00:00Z'); // 10:00am EST
    const end = Date.parse('2026-12-07T17:00:00Z'); // 12:00pm EST
    expect(formatShortTimeRange(start, end, 'America/New_York')).toBe('10am–12pm');
    expect(formatDurationLabel(30)).toBe('30m');
    expect(formatDurationLabel(90)).toBe('1h 30m');
    expect(formatDurationLabel(120)).toBe('2h');
  });
});
