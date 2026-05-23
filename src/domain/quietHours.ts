import { DateTime } from "luxon";
import { DomainValidationError } from "./errors.js";
import type { QuietHours } from "./types.js";

const localTimePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const validateQuietHours = (quietHours: QuietHours): void => {
  if (!localTimePattern.test(quietHours.startLocalTime)) {
    throw new DomainValidationError("quietHours.startLocalTime must be HH:mm");
  }

  if (!localTimePattern.test(quietHours.endLocalTime)) {
    throw new DomainValidationError("quietHours.endLocalTime must be HH:mm");
  }

  if (!DateTime.local().setZone(quietHours.timezone).isValid) {
    throw new DomainValidationError("quietHours.timezone must be a valid IANA timezone");
  }
};

export const isWithinQuietHours = (datetimeIso: string, quietHours: QuietHours | null): boolean => {
  if (!quietHours?.enabled) {
    return false;
  }

  validateQuietHours(quietHours);

  const instant = DateTime.fromISO(datetimeIso, { setZone: true });
  if (!instant.isValid) {
    throw new DomainValidationError("datetime must be a valid ISO datetime");
  }

  const local = instant.setZone(quietHours.timezone);
  const localMinutes = local.hour * 60 + local.minute;
  const startMinutes = parseLocalMinutes(quietHours.startLocalTime);
  const endMinutes = parseLocalMinutes(quietHours.endLocalTime);

  if (startMinutes === endMinutes) {
    return true;
  }

  if (startMinutes < endMinutes) {
    return localMinutes >= startMinutes && localMinutes < endMinutes;
  }

  return localMinutes >= startMinutes || localMinutes < endMinutes;
};

const parseLocalMinutes = (value: string): number => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};
