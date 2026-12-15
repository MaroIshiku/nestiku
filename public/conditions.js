const conditions = [
  [[0, 1], 'Clear', 'sun'],
  [[2], 'Partly cloudy', 'partly'],
  [[3], 'Overcast', 'cloud'],
  [[45, 48], 'Fog', 'fog'],
  [[51, 53, 55, 56, 57], 'Drizzle', 'rain'],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'Rain', 'rain'],
  [[71, 73, 75, 77, 85, 86], 'Snow', 'snow'],
  [[95, 96, 99], 'Thunderstorm', 'storm'],
];

export function condition(code, daylight = 1) {
  const [, label, shape] = conditions.find(([codes]) => codes.includes(code)) || [[], 'Current conditions', 'cloud'];
  return { label, shape: !daylight && shape === 'sun' ? 'moon' : shape };
}

export function weatherSymbol(shape) {
  const cloud = '<path d="M8 23a6 6 0 0 1-1-12 9 9 0 0 1 17 2 5 5 0 0 1 0 10Z"/>';
  const sun =
    '<circle cx="16" cy="16" r="7"/><path d="M16 2v3m0 22v3M2 16h3m22 0h3M6 6l2 2m16 16 2 2M6 26l2-2M24 8l2-2"/>';
  const shapes = {
    sun,
    moon: '<path d="M25 21A12 12 0 0 1 12 4a12 12 0 1 0 13 17Z"/>',
    partly: '<g transform="translate(9 -1) scale(.7)">' + sun + '</g><g transform="translate(0 6) scale(.9)">' + cloud +
      '</g>',
    fog: cloud + '<path d="M7 27h17M12 30h7"/>',
    rain: cloud + '<path d="m10 26-2 4m9-4-2 4m9-4-2 4"/>',
    snow: cloud + '<path d="M8 28h.1m7.9 1h.1m7.9-1h.1" stroke-width="3"/>',
    storm: cloud + '<path d="m17 24-3 3h4l-3 4"/>',
    cloud,
  };
  return `<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${
    shapes[shape] || cloud
  }</svg>`;
}
