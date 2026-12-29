package com.rk.dashboard.service;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * When a program exam opens: its date (yyyy-MM-dd) plus, if the exam's "schedule" is a time of day such as
 * "15:15" or "3:15 PM", that time; otherwise the start of the day. India time throughout.
 */
public final class ExamSchedule {

    static final ZoneId ZONE = ProgramReports.REPORT_ZONE;
    private static final Pattern TIME = Pattern.compile("^(\\d{1,2})[:.](\\d{2})\\s*([AaPp])\\.?\\s*[Mm]?\\.?$|^(\\d{1,2})[:.](\\d{2})$");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH);

    private ExamSchedule() {}

    /** The exam date as a day, or null when blank or not yyyy-MM-dd. */
    static LocalDate parseDate(String date) {
        if (date == null || date.isBlank()) return null;
        try {
            return LocalDate.parse(date.trim());
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    /** "15:15", "3:15 PM", "3:15pm", "03.15 p.m." → that time; anything else (e.g. "Anytime") → null. */
    static LocalTime parseStartTime(String schedule) {
        if (schedule == null) return null;
        Matcher m = TIME.matcher(schedule.trim());
        if (!m.matches()) return null;
        boolean twelveHour = m.group(1) != null;
        int hour = Integer.parseInt(twelveHour ? m.group(1) : m.group(4));
        int minute = Integer.parseInt(twelveHour ? m.group(2) : m.group(5));
        if (minute > 59) return null;
        if (twelveHour) {
            if (hour < 1 || hour > 12) return null;
            boolean pm = m.group(3).equalsIgnoreCase("p");
            hour = hour % 12 + (pm ? 12 : 0);
        } else if (hour > 23) {
            return null;
        }
        return LocalTime.of(hour, minute);
    }

    /** When the exam opens, or null when it has no usable date (then it is never gated). */
    static ZonedDateTime opensAt(String date, String schedule) {
        LocalDate day = parseDate(date);
        if (day == null) return null;
        LocalTime time = parseStartTime(schedule);
        return (time == null ? day.atStartOfDay() : day.atTime(time)).atZone(ZONE);
    }

    /** ISO-8601 with offset (e.g. 2026-12-30T15:15+05:30), or null. */
    static String opensAtIso(String date, String schedule) {
        ZonedDateTime at = opensAt(date, schedule);
        return at == null ? null : at.toOffsetDateTime().toString();
    }

    static boolean isOpen(String date, String schedule, ZonedDateTime now) {
        ZonedDateTime at = opensAt(date, schedule);
        return at == null || !now.isBefore(at);
    }

    /** "This exam opens today at 3:15 PM." / "… on 31 Dec 2026 at 3:15 PM." / "… on 31 Dec 2026." */
    static String notOpenMessage(String date, String schedule, ZonedDateTime now) {
        ZonedDateTime at = opensAt(date, schedule);
        if (at == null) return "This exam is not open yet.";
        boolean hasTime = parseStartTime(schedule) != null;
        String time = hasTime ? " at " + at.format(CLOCK) : "";
        if (at.toLocalDate().equals(now.withZoneSameInstant(ZONE).toLocalDate())) {
            return "This exam opens today" + (hasTime ? time : "") + ".";
        }
        return "This exam opens on " + at.format(DAY) + time + ".";
    }
}
