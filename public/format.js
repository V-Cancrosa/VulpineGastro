const SPACE_GROUP = /[\s\u00a0\u202f]/g;

export function parseLocalizedDecimal(value, maxFractionDigits = 2) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const normalized = raw.replace(SPACE_GROUP, '');
  const pattern = maxFractionDigits > 0
    ? new RegExp(`^(?:\\d+(?:,\\d{1,${maxFractionDigits}})?|,\\d{1,${maxFractionDigits}})$`)
    : /^\d+$/;
  if (!pattern.test(normalized)) return null;
  const parsed = Number(normalized.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function formatNumber(value, fractionDigits = 2, useGrouping = true) {
  return Number(value || 0).toLocaleString('pl-PL', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    useGrouping,
  });
}

export function formatMoney(value) {
  return `${formatNumber(value)} zł`;
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pl-PL', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  });
}

export function parseTime24(value) {
  const raw = String(value ?? '').trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : null;
}

export function parseDateTime24(value) {
  const match = /^(\d{4}-\d{2}-\d{2})[ T]((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const date = new Date(`${match[1]}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return null;
  return `${match[1]}T${match[2]}`;
}

export function formatDateTimeInput(value) {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(0, 16).replace('T', ' ');
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  const datePart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const timePart = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${datePart} ${timePart}`;
}
