import { isSaPublicHoliday as isHoliday } from '../../lib/sa-holidays';

/** True for a South African public holiday; `month` is 0-11. Single source: lib/sa-holidays. */
export const isSaPublicHoliday = (year: number, month: number, day: number): boolean =>
    isHoliday(year, month + 1, day);
