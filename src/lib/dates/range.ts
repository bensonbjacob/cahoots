const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function offsetMs(at: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value]),
  )
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000
}

/** Instant of local 00:00 on a calendar day (month/day may overflow, so day + 1 works). */
function localMidnight(y: number, mo: number, d: number, timeZone: string): number {
  const wall = Date.UTC(y, mo - 1, d)
  // Two passes: the offset at the guess can differ from the one at local midnight on DST days.
  const first = wall - offsetMs(wall, timeZone)
  return wall - offsetMs(first, timeZone)
}

/** Local 00:00 of a YYYY-MM-DD day, as epoch ms. Other strings fall back to Date.parse. */
export function localDayStart(date: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): number {
  const m = DAY.exec(date)
  return m ? localMidnight(+m[1], +m[2], +m[3], timeZone) : Date.parse(date)
}

/** Local 00:00 of the day after a YYYY-MM-DD day: the exclusive upper bound that makes --until cover its whole day. */
export function localDayEnd(date: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): number {
  const m = DAY.exec(date)
  return m ? localMidnight(+m[1], +m[2], +m[3] + 1, timeZone) : Date.parse(date) + 86_400_000
}
