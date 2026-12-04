import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_REMINDER_TIME, LAST_REMINDER_TIME, canHoldTime, parseReminderTime } from '../src/reminder-time.js';
import { formatAgentDateTime, isValidTimeZone } from '../src/timezone.js';

const FORMATTED_RE = /^([+-]?\d{4,6}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})([+-]\d{2}:\d{2}(?::\d{2})?) \[(.+)\]$/;

function extractOfferedTimes(message: string): string[] {
  // Error messages name suggested values after "like " or "mean: " as JSON strings joined by " or ".
  const tail = message.split(/mean: |like /).at(-1) ?? '';
  return [...tail.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Spring-forward nonexistent wall times across diverse IANA zones
// ─────────────────────────────────────────────────────────────────────────────

for (const {
  label,
  zone,
  beforeLastMs,
  beforeUtc,
  gapTimes,
  afterFirstMs,
  afterUtc,
  beforeOffset,
  afterOffset,
} of [
  {
    label: 'America/New_York 2026 (+1h)',
    zone: 'America/New_York',
    beforeLastMs: '2026-03-08T01:59:59.999',
    beforeUtc: '2026-03-08T06:59:59.999Z',
    gapTimes: ['2026-03-08T02:00:00.000', '2026-03-08T02:30', '2026-03-08T02:59:59.999'],
    afterFirstMs: '2026-03-08T03:00:00.000',
    afterUtc: '2026-03-08T07:00:00.000Z',
    beforeOffset: '-05:00',
    afterOffset: '-04:00',
  },
  {
    label: 'Europe/London 2026 (+1h from zero offset)',
    zone: 'Europe/London',
    beforeLastMs: '2026-03-29T00:59:59.999',
    beforeUtc: '2026-03-29T00:59:59.999Z',
    gapTimes: ['2026-03-29T01:00:00.000', '2026-03-29T01:30', '2026-03-29T01:59:59.999'],
    afterFirstMs: '2026-03-29T02:00:00.000',
    afterUtc: '2026-03-29T01:00:00.000Z',
    beforeOffset: '+00:00',
    afterOffset: '+01:00',
  },
  {
    label: 'Australia/Sydney 2026 (+1h southern hemisphere)',
    zone: 'Australia/Sydney',
    beforeLastMs: '2026-10-04T01:59:59.999',
    beforeUtc: '2026-10-03T15:59:59.999Z',
    gapTimes: ['2026-10-04T02:00:00.000', '2026-10-04T02:30', '2026-10-04T02:59:59.999'],
    afterFirstMs: '2026-10-04T03:00:00.000',
    afterUtc: '2026-10-03T16:00:00.000Z',
    beforeOffset: '+10:00',
    afterOffset: '+11:00',
  },
  {
    label: 'Australia/Lord_Howe 2026 (+30m shift)',
    zone: 'Australia/Lord_Howe',
    beforeLastMs: '2026-10-04T01:59:59.999',
    beforeUtc: '2026-10-03T15:29:59.999Z',
    gapTimes: ['2026-10-04T02:00:00.000', '2026-10-04T02:15', '2026-10-04T02:29:59.999'],
    // 02:30 EXISTS in Lord Howe because the shift is only 30 minutes!
    afterFirstMs: '2026-10-04T02:30:00.000',
    afterUtc: '2026-10-03T15:30:00.000Z',
    beforeOffset: '+10:30',
    afterOffset: '+11:00',
  },
  {
    label: 'Pacific/Chatham 2026 (+1h on +12:45/+13:45)',
    zone: 'Pacific/Chatham',
    beforeLastMs: '2026-09-27T02:44:59.999',
    beforeUtc: '2026-09-26T13:59:59.999Z',
    gapTimes: ['2026-09-27T02:45:00.000', '2026-09-27T03:00', '2026-09-27T03:44:59.999'],
    afterFirstMs: '2026-09-27T03:45:00.000',
    afterUtc: '2026-09-26T14:00:00.000Z',
    beforeOffset: '+12:45',
    afterOffset: '+13:45',
  },
  {
    label: 'America/St_Johns 2026 (+1h on -03:30/-02:30)',
    zone: 'America/St_Johns',
    beforeLastMs: '2026-03-08T01:59:59.999',
    beforeUtc: '2026-03-08T05:29:59.999Z',
    gapTimes: ['2026-03-08T02:00:00.000', '2026-03-08T02:30', '2026-03-08T02:59:59.999'],
    afterFirstMs: '2026-03-08T03:00:00.000',
    afterUtc: '2026-03-08T05:30:00.000Z',
    beforeOffset: '-03:30',
    afterOffset: '-02:30',
  },
  {
    label: 'Antarctica/Troll 2026 (+2h shift)',
    zone: 'Antarctica/Troll',
    beforeLastMs: '2026-03-29T00:59:59.999',
    beforeUtc: '2026-03-29T00:59:59.999Z',
    gapTimes: ['2026-03-29T01:00:00.000', '2026-03-29T01:30', '2026-03-29T02:30', '2026-03-29T02:59:59.999'],
    afterFirstMs: '2026-03-29T03:00:00.000',
    afterUtc: '2026-03-29T01:00:00.000Z',
    beforeOffset: '+00:00',
    afterOffset: '+02:00',
  },
]) {
  test(`spring-forward gap boundaries and rejection: ${label}`, () => {
    const beforeMs = parseReminderTime(beforeLastMs, zone);
    const afterMs = parseReminderTime(afterFirstMs, zone);
    assert.equal(beforeMs, Date.parse(beforeUtc));
    assert.equal(afterMs, Date.parse(afterUtc));
    // 1 ms before transition to exact transition instant is strictly 1 ms of elapsed UTC time.
    assert.equal(afterMs - beforeMs, 1);

    for (const gap of gapTimes) {
      let message = '';
      assert.throws(() => {
        try {
          parseReminderTime(gap, zone);
        } catch (err) {
          message = (err as Error).message;
          throw err;
        }
      }, /doesn't exist/);
      assert.ok(message.includes(zone), message);
      const offered = extractOfferedTimes(message);
      assert.deepEqual(offered, [`${gap}${beforeOffset}`, `${gap}${afterOffset}`]);
      // Both explicit-offset alternatives offered to the user parse cleanly.
      for (const explicit of offered) {
        assert.doesNotThrow(() => parseReminderTime(explicit, zone), explicit);
      }
    }
  });
}

test('midnight spring-forward skips reject date-only and previous-day 24:00 forms', () => {
  assert.throws(
    () => parseReminderTime('2026-03-08', 'America/Havana'),
    /is read as 2026-03-08T00:00, which doesn't exist in America\/Havana.*"2026-03-08T00:00-05:00" or "2026-03-08T00:00-04:00"/,
  );
  assert.throws(
    () => parseReminderTime('2026-03-07T24:00', 'America/Havana'),
    /doesn't exist in America\/Havana.*"2026-03-07T24:00-05:00" or "2026-03-07T24:00-04:00"/,
  );
  assert.equal(parseReminderTime('2026-03-08T01:00', 'America/Havana'), Date.parse('2026-03-08T05:00:00Z'));

  // Full skipped calendar day (dateline jump in Pacific/Apia).
  assert.throws(() => parseReminderTime('2011-12-30', 'Pacific/Apia'), /doesn't exist in Pacific\/Apia/);
  assert.throws(() => parseReminderTime('2011-12-30T23:59:59', 'Pacific/Apia'), /doesn't exist in Pacific\/Apia/);
  assert.equal(parseReminderTime('2011-12-29T23:59:59', 'Pacific/Apia'), Date.parse('2011-12-30T09:59:59Z'));
  assert.equal(parseReminderTime('2011-12-31T00:00:00', 'Pacific/Apia'), Date.parse('2011-12-30T10:00:00Z'));
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Fall-back ambiguous wall times and explicit disambiguation
// ─────────────────────────────────────────────────────────────────────────────

for (const {
  label,
  zone,
  beforeLastMs,
  beforeUtc,
  foldTimes,
  afterFirstMs,
  afterUtc,
  firstOffset,
  secondOffset,
  shiftMinutes,
} of [
  {
    label: 'America/New_York 2026 (-1h fold)',
    zone: 'America/New_York',
    beforeLastMs: '2026-11-01T00:59:59.999',
    beforeUtc: '2026-11-01T04:59:59.999Z',
    foldTimes: ['2026-11-01T01:00:00.000', '2026-11-01T01:30', '2026-11-01T01:59:59.999'],
    afterFirstMs: '2026-11-01T02:00:00.000',
    afterUtc: '2026-11-01T07:00:00.000Z',
    firstOffset: '-04:00',
    secondOffset: '-05:00',
    shiftMinutes: 60,
  },
  {
    label: 'Europe/London 2026 (-1h fold into +00:00)',
    zone: 'Europe/London',
    beforeLastMs: '2026-10-25T00:59:59.999',
    beforeUtc: '2026-10-24T23:59:59.999Z',
    foldTimes: ['2026-10-25T01:00:00.000', '2026-10-25T01:30', '2026-10-25T01:59:59.999'],
    afterFirstMs: '2026-10-25T02:00:00.000',
    afterUtc: '2026-10-25T02:00:00.000Z',
    firstOffset: '+01:00',
    secondOffset: '+00:00',
    shiftMinutes: 60,
  },
  {
    label: 'Australia/Sydney 2026 (-1h southern hemisphere)',
    zone: 'Australia/Sydney',
    beforeLastMs: '2026-04-05T01:59:59.999',
    beforeUtc: '2026-04-04T14:59:59.999Z',
    foldTimes: ['2026-04-05T02:00:00.000', '2026-04-05T02:30', '2026-04-05T02:59:59.999'],
    afterFirstMs: '2026-04-05T03:00:00.000',
    afterUtc: '2026-04-04T17:00:00.000Z',
    firstOffset: '+11:00',
    secondOffset: '+10:00',
    shiftMinutes: 60,
  },
  {
    label: 'Australia/Lord_Howe 2026 (-30m fold)',
    zone: 'Australia/Lord_Howe',
    beforeLastMs: '2026-04-05T01:29:59.999',
    beforeUtc: '2026-04-04T14:29:59.999Z',
    foldTimes: ['2026-04-05T01:30:00.000', '2026-04-05T01:45', '2026-04-05T01:59:59.999'],
    afterFirstMs: '2026-04-05T02:00:00.000',
    afterUtc: '2026-04-04T15:30:00.000Z',
    firstOffset: '+11:00',
    secondOffset: '+10:30',
    shiftMinutes: 30,
  },
  {
    label: 'Pacific/Chatham 2026 (-1h fold on +13:45/+12:45)',
    zone: 'Pacific/Chatham',
    beforeLastMs: '2026-04-05T02:44:59.999',
    beforeUtc: '2026-04-04T12:59:59.999Z',
    foldTimes: ['2026-04-05T02:45:00.000', '2026-04-05T03:00', '2026-04-05T03:44:59.999'],
    afterFirstMs: '2026-04-05T03:45:00.000',
    afterUtc: '2026-04-04T15:00:00.000Z',
    firstOffset: '+13:45',
    secondOffset: '+12:45',
    shiftMinutes: 60,
  },
  {
    label: 'America/St_Johns 2026 (-1h fold on -02:30/-03:30)',
    zone: 'America/St_Johns',
    beforeLastMs: '2026-11-01T00:59:59.999',
    beforeUtc: '2026-11-01T03:29:59.999Z',
    foldTimes: ['2026-11-01T01:00:00.000', '2026-11-01T01:30', '2026-11-01T01:59:59.999'],
    afterFirstMs: '2026-11-01T02:00:00.000',
    afterUtc: '2026-11-01T05:30:00.000Z',
    firstOffset: '-02:30',
    secondOffset: '-03:30',
    shiftMinutes: 60,
  },
  {
    label: 'Antarctica/Troll 2026 (-2h fold)',
    zone: 'Antarctica/Troll',
    beforeLastMs: '2026-10-25T00:59:59.999',
    beforeUtc: '2026-10-24T22:59:59.999Z',
    foldTimes: ['2026-10-25T01:00:00.000', '2026-10-25T01:30', '2026-10-25T02:30', '2026-10-25T02:59:59.999'],
    afterFirstMs: '2026-10-25T03:00:00.000',
    afterUtc: '2026-10-25T03:00:00.000Z',
    firstOffset: '+02:00',
    secondOffset: '+00:00',
    shiftMinutes: 120,
  },
]) {
  test(`fall-back fold boundaries, ambiguity rejection, and disambiguation: ${label}`, () => {
    const beforeMs = parseReminderTime(beforeLastMs, zone);
    const afterMs = parseReminderTime(afterFirstMs, zone);
    assert.equal(beforeMs, Date.parse(beforeUtc));
    assert.equal(afterMs, Date.parse(afterUtc));
    // Elapsed UTC across the entire repeated interval is 2 * shiftMinutes (plus 1 ms).
    assert.equal(afterMs - beforeMs, 2 * shiftMinutes * 60_000 + 1);

    for (const fold of foldTimes) {
      let message = '';
      assert.throws(() => {
        try {
          parseReminderTime(fold, zone);
        } catch (err) {
          message = (err as Error).message;
          throw err;
        }
      }, /happens twice/);
      const offered = extractOfferedTimes(message);
      assert.deepEqual(offered, [`${fold}${firstOffset}`, `${fold}${secondOffset}`]);

      const firstInstant = parseReminderTime(offered[0], zone);
      const secondInstant = parseReminderTime(offered[1], zone);
      assert.equal(secondInstant - firstInstant, shiftMinutes * 60_000);

      // Both disambiguated instants format with their distinct real offsets in the zone.
      assert.ok(formatAgentDateTime(firstInstant, zone).includes(`${firstOffset} [${zone}]`));
      assert.ok(formatAgentDateTime(secondInstant, zone).includes(`${secondOffset} [${zone}]`));
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Non-integer offsets, year boundaries, leap days, and Date range boundaries
// ─────────────────────────────────────────────────────────────────────────────

test('half-hour, 45-minute, and extreme UTC+14 / UTC-11 zones parse and format consistently', () => {
  for (const [zone, wall, expectedUtc, expectedFormatted] of [
    ['Asia/Kolkata', '2026-07-15T09:00', '2026-07-15T03:30:00Z', '2026-07-15T09:00:00+05:30 [Asia/Kolkata]'],
    ['Asia/Kathmandu', '2026-07-15T09:00', '2026-07-15T03:15:00Z', '2026-07-15T09:00:00+05:45 [Asia/Kathmandu]'],
    ['Pacific/Chatham', '2026-07-15T09:00', '2026-07-14T20:15:00Z', '2026-07-15T09:00:00+12:45 [Pacific/Chatham]'],
    ['Pacific/Chatham', '2026-01-15T09:00', '2026-01-14T19:15:00Z', '2026-01-15T09:00:00+13:45 [Pacific/Chatham]'],
    ['America/St_Johns', '2026-01-15T09:00', '2026-01-15T12:30:00Z', '2026-01-15T09:00:00-03:30 [America/St_Johns]'],
    ['America/St_Johns', '2026-07-15T09:00', '2026-07-15T11:30:00Z', '2026-07-15T09:00:00-02:30 [America/St_Johns]'],
    ['Pacific/Kiritimati', '2026-01-01T00:00', '2025-12-31T10:00:00Z', '2026-01-01T00:00:00+14:00 [Pacific/Kiritimati]'],
    ['Pacific/Niue', '2025-12-31T23:59:59', '2026-01-01T10:59:59Z', '2025-12-31T23:59:59-11:00 [Pacific/Niue]'],
  ]) {
    assert.equal(isValidTimeZone(zone), true);
    const ms = parseReminderTime(wall, zone);
    assert.equal(ms, Date.parse(expectedUtc));
    assert.equal(formatAgentDateTime(ms, zone), expectedFormatted);
  }
});

test('year boundaries, 24:00 rollovers, and leap days work cleanly across time zones', () => {
  assert.equal(parseReminderTime('2025-12-31T24:00', 'America/New_York'), Date.parse('2026-01-01T05:00:00Z'));
  assert.equal(parseReminderTime('2025-12-31T24:00', 'Pacific/Kiritimati'), Date.parse('2025-12-31T10:00:00Z'));
  assert.equal(parseReminderTime('2024-02-29T23:59:59', 'Asia/Kathmandu'), Date.parse('2024-02-29T18:14:59Z'));
  assert.equal(parseReminderTime('2024-02-29T24:00', 'Asia/Kathmandu'), Date.parse('2024-02-29T18:15:00Z'));
  assert.equal(parseReminderTime('2028-02-29T00:00', 'America/St_Johns'), Date.parse('2028-02-29T03:30:00Z'));
  assert.throws(() => parseReminderTime('2026-02-29T09:00', 'America/New_York'), /doesn't have, 2026-02-29/);
  assert.throws(() => parseReminderTime('2100-02-29T09:00', 'UTC'), /doesn't have, 2100-02-29/);
});

test('positive offsets on the maximum Date day that resolve <= MAX_DATE_MS are accepted', () => {
  const maxMs = Date.parse(LAST_REMINDER_TIME);
  assert.equal(canHoldTime(maxMs), true);

  // Explicit positive offsets on +275760-09-13 resolving to exact MAX_DATE_MS.
  assert.equal(parseReminderTime('+275760-09-13T05:30:00+05:30', 'UTC'), maxMs);
  assert.equal(parseReminderTime('+275760-09-13T14:00:00+14:00', 'UTC'), maxMs);
  assert.throws(() => parseReminderTime('+275760-09-13T05:30:01+05:30', 'UTC'), /outside the times a reminder can hold/);

  // Offset-less wall times in positive-offset zones resolving to exact MAX_DATE_MS.
  assert.equal(parseReminderTime('+275760-09-13T05:30', 'Asia/Kolkata'), maxMs);
  assert.equal(parseReminderTime('+275760-09-13T14:00', 'Pacific/Kiritimati'), maxMs);
  assert.throws(() => parseReminderTime('+275760-09-13T05:30:01', 'Asia/Kolkata'), /outside the times a reminder can hold/);

  // Negative-offset zone on the same date overflows past MAX_DATE_MS and is still refused.
  assert.throws(() => parseReminderTime('+275760-09-13T00:00', 'America/New_York'), /outside the times a reminder can hold/);

  // Minimum boundary remains exact and valid.
  assert.equal(parseReminderTime(FIRST_REMINDER_TIME, 'UTC'), Date.parse(FIRST_REMINDER_TIME));
});

test('formatAgentDateTime emits valid round-trippable ISO-8601 years across the entire Date range', () => {
  for (const [iso, expectedFormatted] of [
    ['0042-07-15T09:00:00Z', '0042-07-15T09:00:00+00:00 [UTC]'],
    ['0001-01-01T00:00:00Z', '0001-01-01T00:00:00+00:00 [UTC]'],
    ['0000-01-01T00:00:00Z', '0000-01-01T00:00:00+00:00 [UTC]'],
    ['-000001-06-15T12:00:00Z', '-000001-06-15T12:00:00+00:00 [UTC]'],
    ['-271821-04-20T00:00:00Z', '-271821-04-20T00:00:00+00:00 [UTC]'],
    ['+010000-01-01T00:00:00Z', '+010000-01-01T00:00:00+00:00 [UTC]'],
    ['+275760-09-13T00:00:00Z', '+275760-09-13T00:00:00+00:00 [UTC]'],
  ]) {
    const ms = Date.parse(iso);
    const formatted = formatAgentDateTime(ms, 'UTC');
    assert.equal(formatted, expectedFormatted);
    const match = FORMATTED_RE.exec(formatted);
    assert.ok(match, formatted);
    assert.equal(parseReminderTime(`${match[1]}${match[2]}`, 'UTC'), ms);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Recurring & relative reminders across DST transitions
// ─────────────────────────────────────────────────────────────────────────────

test('hourly recurring reminders across spring-forward and fall-back keep exact UTC cadence without skipping or doubling', () => {
  const hourMs = 3_600_000;

  // Spring forward in America/New_York: 2026-03-08 01:30 EST -> +1h = 03:30 EDT -> +1h = 04:30 EDT.
  const springStart = parseReminderTime('2026-03-08T01:30', 'America/New_York');
  const springFires = [0, 1, 2].map((n) => formatAgentDateTime(springStart + n * hourMs, 'America/New_York'));
  assert.deepEqual(springFires, [
    '2026-03-08T01:30:00-05:00 [America/New_York]',
    '2026-03-08T03:30:00-04:00 [America/New_York]',
    '2026-03-08T04:30:00-04:00 [America/New_York]',
  ]);

  // Fall back in America/New_York: 2026-11-01 00:30 EDT -> 01:30 EDT -> 01:30 EST -> 02:30 EST.
  const fallStart = parseReminderTime('2026-11-01T00:30', 'America/New_York');
  const fallFires = [0, 1, 2, 3].map((n) => formatAgentDateTime(fallStart + n * hourMs, 'America/New_York'));
  assert.deepEqual(fallFires, [
    '2026-11-01T00:30:00-04:00 [America/New_York]',
    '2026-11-01T01:30:00-04:00 [America/New_York]',
    '2026-11-01T01:30:00-05:00 [America/New_York]',
    '2026-11-01T02:30:00-05:00 [America/New_York]',
  ]);

  // 30-minute recurring reminder across Australia/Lord_Howe spring-forward (+30m) and fall-back (-30m).
  const halfHourMs = 1_800_000;
  const lhSpring = parseReminderTime('2026-10-04T01:45', 'Australia/Lord_Howe');
  assert.deepEqual(
    [0, 1, 2].map((n) => formatAgentDateTime(lhSpring + n * halfHourMs, 'Australia/Lord_Howe')),
    [
      '2026-10-04T01:45:00+10:30 [Australia/Lord_Howe]',
      '2026-10-04T02:45:00+11:00 [Australia/Lord_Howe]',
      '2026-10-04T03:15:00+11:00 [Australia/Lord_Howe]',
    ],
  );
  const lhFall = parseReminderTime('2026-04-05T01:15', 'Australia/Lord_Howe');
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => formatAgentDateTime(lhFall + n * halfHourMs, 'Australia/Lord_Howe')),
    [
      '2026-04-05T01:15:00+11:00 [Australia/Lord_Howe]',
      '2026-04-05T01:45:00+11:00 [Australia/Lord_Howe]',
      '2026-04-05T01:45:00+10:30 [Australia/Lord_Howe]',
      '2026-04-05T02:15:00+10:30 [Australia/Lord_Howe]',
    ],
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. Property test across transitions in 12 diverse IANA zones (2026–2027)
// ─────────────────────────────────────────────────────────────────────────────

test('round-trip property holds for every instant around every 2026–2027 DST transition across 12 IANA zones', () => {
  const zones = [
    'America/New_York',
    'America/Los_Angeles',
    'America/St_Johns',
    'America/Havana',
    'America/Santiago',
    'Europe/London',
    'Europe/Berlin',
    'Australia/Sydney',
    'Australia/Lord_Howe',
    'Pacific/Chatham',
    'Antarctica/Troll',
    'Africa/Casablanca',
  ];

  let transitionCount = 0;
  let instantCount = 0;

  for (const zone of zones) {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    const offsetOf = (ms: number) => fmt.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value;

    const start = Date.UTC(2026, 0, 1);
    const end = Date.UTC(2028, 0, 1);
    let prev = offsetOf(start);

    for (let t = start + 12 * 3_600_000; t <= end; t += 12 * 3_600_000) {
      const cur = offsetOf(t);
      if (cur === prev) continue;
      transitionCount += 1;

      // Binary search exact transition second.
      let lo = t - 12 * 3_600_000;
      let hi = t;
      while (hi - lo > 1000) {
        const mid = Math.floor((lo + hi) / 2000) * 1000;
        if (mid === lo) break;
        if (offsetOf(mid) === prev) lo = mid;
        else hi = mid;
      }

      for (const delta of [-7_200_000, -3_600_000, -1_800_000, -60_000, -1000, 0, 1000, 60_000, 1_800_000, 3_600_000, 7_200_000]) {
        const instant = hi + delta;
        instantCount += 1;
        const formatted = formatAgentDateTime(instant, zone);
        const match = FORMATTED_RE.exec(formatted);
        assert.ok(match, `invalid format ${formatted}`);
        const [, wall, offset, formattedZone] = match;
        assert.equal(formattedZone, zone);

        // Property 1: wall + explicit offset always round-trips to the exact instant.
        assert.equal(parseReminderTime(`${wall}${offset}`, zone), instant);

        // Property 2: wall without offset either resolves to the exact instant,
        // or throws "happens twice" offering both offsets, one of which resolves to instant.
        try {
          assert.equal(parseReminderTime(wall, zone), instant);
        } catch (err) {
          const message = (err as Error).message;
          assert.match(message, /happens twice/, `${zone} ${wall} (${new Date(instant).toISOString()}): ${message}`);
          const offered = extractOfferedTimes(message);
          assert.equal(offered.length, 2, message);
          const resolved = offered.map((o) => parseReminderTime(o, zone));
          assert.ok(resolved.includes(instant), `offered ${JSON.stringify(offered)} did not include ${instant}`);
        }
      }
      prev = cur;
    }
  }

  assert.ok(transitionCount >= 40, `expected at least 40 DST transitions, found ${transitionCount}`);
  assert.ok(instantCount >= 440, `expected at least 440 checked instants, found ${instantCount}`);
});
