// Synthetic hourly fixture inspired by the screenshot's shape, never market data.
export function demoBars() {
  const anchors = [[0, 350], [12, 356], [24, 354], [44, 382], [57, 368], [74, 389], [91, 375]];
  const bars = [];
  let previous = 350;
  for (let i = 0; i <= 91; i++) {
    const right = anchors.findIndex(x => x[0] >= i);
    const a = anchors[Math.max(0, right - 1)], b = anchors[right];
    const price = a[1] + (b[1] - a[1]) * (b[0] === a[0] ? 0 : (i - a[0]) / (b[0] - a[0])) + Math.sin(i * 1.7) * 0.35;
    const day = Math.floor(i / 16);
    const date = new Date(Date.UTC(2026, 9, 5));
    let remaining = day;
    while (remaining > 0) { date.setUTCDate(date.getUTCDate() + 1); if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) remaining--; }
    const clock = String(4 + i % 16).padStart(2, '0');
    bars.push({ date: `${date.toISOString().slice(0, 10)} ${clock}:00`, open: previous, close: price, high: Math.max(previous, price) + 0.45, low: Math.min(previous, price) - 0.45, volume: Math.round(65000 + (Math.sin(i * 2.8) + 1) * 120000) });
    previous = price;
  }
  return bars;
}

// A separate simulation fixture; the original detector demo is kept intact.
export function backtestDemoBars() {
  const bars = demoBars();
  const prices = [380, 385, 392, 398, 395, 388, 383, 386, 393, 400, 405, 401, 396, 392, 390, 388, 391, 398, 405, 410, 414, 407, 398, 395, 402, 415, 424, 418, 409, 426, 430, 420, 415, 410, 405, 399, 393, 400, 410, 425, 435, 429, 420, 412, 416, 426, 441, 444, 436, 430, 437, 446, 451, 447];
  const date = new Date('2026-10-13T12:00:00Z');
  for (const [i, close] of prices.entries()) {
    if (i && i % 6 === 0) {
      do { date.setUTCDate(date.getUTCDate() + 1); } while ([0, 6].includes(date.getUTCDay()));
    }
    const open = bars.at(-1).close;
    bars.push({ date: `${date.toISOString().slice(0, 10)} ${10 + i % 6}:00`, open, close, high: Math.max(open, close) + 0.3, low: Math.min(open, close) - 0.3, volume: 120000 + i * 2000 });
  }
  return bars;
}
