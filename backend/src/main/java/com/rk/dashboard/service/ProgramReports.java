package com.rk.dashboard.service;

import com.rk.dashboard.model.ProgramResultRowDTO;
import com.rk.dashboard.model.ProgramResultsDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionStatDTO;
import com.rk.dashboard.model.SectionScoreDTO;
import com.rk.dashboard.repository.ProgramRepository.AttemptRow;
import com.rk.dashboard.repository.ProgramRepository.RosterStatusRow;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;

/**
 * Pure helpers for program exam reports: results maths (package-private for unit tests) and the
 * Excel workbooks. No database access.
 */
final class ProgramReports {

    /** Report times are shown in Indian Standard Time (the programs are run by Indian colleges). */
    static final ZoneId REPORT_ZONE = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter REPORT_TIME = DateTimeFormatter.ofPattern("dd-MM-yyyy HH:mm");
    private static final String NOT_SET = "(not set)";

    static final double PASS_PERCENTAGE = 40.0;
    static final int QUESTION_SNIPPET = 120;

    static final List<String> RESULT_HEADERS = List.of("Rank", "S.No", "Roll Number", "Name", "Branch", "Batch", "Email",
            "Registered", "Attempted", "Score", "Correct", "Wrong", "Unanswered", "Total Questions", "Percentage",
            "Submitted At", "Attempts");
    static final List<String> STUDENT_HEADERS = List.of("Roll Number", "Name", "Branch", "Batch", "Email",
            "Registered", "Registered At", "In Hall Now");

    private ProgramReports() {}

    // ══ Results maths ═════════════════════════════════════════════════════

    /** Rounds half-up to one decimal. */
    static double round1(double value) {
        return BigDecimal.valueOf(value).setScale(1, RoundingMode.HALF_UP).doubleValue();
    }

    /** right / total × 100, one decimal; 0.0 when the exam has no questions. */
    static double percentage(int right, int totalQuestions) {
        if (totalQuestions <= 0) return 0.0;
        return round1(right * 100.0 / totalQuestions);
    }

    /** totalQuestions − right − wrong, never negative (questions may have been re-uploaded since). */
    static int unanswered(int totalQuestions, int right, int wrong) {
        return Math.max(0, totalQuestions - right - wrong);
    }

    /** First attempt (lowest id) per roll number, only for registered rolls. */
    static Map<String, AttemptRow> firstAttempts(Collection<AttemptRow> attempts, Set<String> registeredRolls) {
        Map<String, AttemptRow> first = new LinkedHashMap<>();
        for (AttemptRow a : attempts) {
            if (a.rollNumber() == null || !registeredRolls.contains(a.rollNumber())) continue;
            AttemptRow current = first.get(a.rollNumber());
            if (current == null || a.id() < current.id()) first.put(a.rollNumber(), a);
        }
        return first;
    }

    /** As {@link #buildRows(List, Set, Collection, int, List, Map)} without section data. */
    static List<ProgramResultRowDTO> buildRows(List<ProgramStudentRow> roster, Set<String> registeredRolls,
                                               Collection<AttemptRow> attempts, int totalQuestions) {
        return buildRows(roster, registeredRolls, attempts, totalQuestions, List.of(), Map.of());
    }

    /**
     * One result row per roster student (in roster order). Values come from the student's FIRST attempt
     * (lowest attempt id); attempts of unregistered rolls are ignored. Per-section correct counts come from the
     * first attempt's stored answers graded against {@code questions} (empty when none were stored).
     *
     * @param attempts         attempts of registered students, any order
     * @param answersByAttempt attempt id → (question id → A-D or null)
     */
    static List<ProgramResultRowDTO> buildRows(List<ProgramStudentRow> roster, Set<String> registeredRolls,
                                               Collection<AttemptRow> attempts, int totalQuestions,
                                               List<QuestionKey> questions,
                                               Map<Integer, Map<Integer, String>> answersByAttempt) {
        return buildRows(roster, registeredRolls, attempts, totalQuestions, questions, answersByAttempt, Scoring.DEFAULT);
    }

    /**
     * As {@link #buildRows(List, Set, Collection, int, List, Map)} with the exam's scoring: score = right × marks
     * per correct − wrong × negative marks; percentage = score / (questions × marks per correct) × 100.
     */
    static List<ProgramResultRowDTO> buildRows(List<ProgramStudentRow> roster, Set<String> registeredRolls,
                                               Collection<AttemptRow> attempts, int totalQuestions,
                                               List<QuestionKey> questions,
                                               Map<Integer, Map<Integer, String>> answersByAttempt,
                                               Scoring scoring) {
        Map<String, AttemptRow> first = firstAttempts(attempts, registeredRolls);
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (AttemptRow a : attempts) {
            if (a.rollNumber() != null) counts.merge(a.rollNumber(), 1, Integer::sum);
        }
        List<ProgramResultRowDTO> rows = new ArrayList<>(roster.size());
        for (ProgramStudentRow s : roster) {
            boolean registered = registeredRolls.contains(s.rollNumber());
            AttemptRow a = registered ? first.get(s.rollNumber()) : null;
            int attemptCount = registered ? counts.getOrDefault(s.rollNumber(), 0) : 0;
            if (a == null) {
                rows.add(new ProgramResultRowDTO(s.rollNumber(), s.name(), s.branch(), s.batch(), s.email(),
                        registered, false, null, null, null, null, totalQuestions, null, null, attemptCount, List.of()));
            } else {
                double score = scoring.score(a.rightAnswers(), a.wrongAnswers());
                rows.add(new ProgramResultRowDTO(s.rollNumber(), s.name(), s.branch(), s.batch(), s.email(),
                        true, true, score, a.rightAnswers(), a.wrongAnswers(),
                        unanswered(totalQuestions, a.rightAnswers(), a.wrongAnswers()), totalQuestions,
                        totalQuestions <= 0 ? 0.0 : round1(scoring.percentage(score, totalQuestions)), a.attemptDate(),
                        attemptCount, sectionScores(questions, answersByAttempt.get(a.id()))));
            }
        }
        return rows;
    }

    /** Correct answers per section (sections in order of first appearance); empty if no answers were stored. */
    static List<SectionScoreDTO> sectionScores(List<QuestionKey> questions, Map<Integer, String> answers) {
        if (answers == null || answers.isEmpty() || questions.isEmpty()) return List.of();
        Map<String, int[]> bySection = new LinkedHashMap<>();
        for (QuestionKey q : questions) {
            int[] c = bySection.computeIfAbsent(ExamResults.sectionOf(q), k -> new int[2]);
            c[1]++;
            if (ExamResults.isCorrect(q, ExamResults.normalizeAnswer(answers.get(q.id())))) c[0]++;
        }
        List<SectionScoreDTO> out = new ArrayList<>();
        bySection.forEach((name, c) -> out.add(new SectionScoreDTO(name, c[0], c[1])));
        return out;
    }

    /**
     * Per-question analysis over the given answer sets (one per student's first attempt with stored answers).
     * correctPercent is of all those students; skipped = students who didn't answer the question.
     */
    static List<QuestionStatDTO> questionStats(List<QuestionKey> questions, Collection<Map<Integer, String>> answerSets) {
        int n = answerSets.size();
        List<QuestionStatDTO> out = new ArrayList<>(questions.size());
        int number = 1;
        for (QuestionKey q : questions) {
            Map<String, Integer> options = new LinkedHashMap<>();
            for (String o : List.of("A", "B", "C", "D")) options.put(o, 0);
            int answered = 0, correct = 0;
            for (Map<Integer, String> answers : answerSets) {
                String a = ExamResults.normalizeAnswer(answers.get(q.id()));
                if (a == null) continue;
                answered++;
                options.merge(a, 1, Integer::sum);
                if (ExamResults.isCorrect(q, a)) correct++;
            }
            options.put("skipped", n - answered);
            String text = q.text() == null ? "" : q.text().trim();
            if (text.length() > QUESTION_SNIPPET) text = text.substring(0, QUESTION_SNIPPET);
            String key = q.correctAnswer() == null ? null : q.correctAnswer().trim().toUpperCase(java.util.Locale.ROOT);
            out.add(new QuestionStatDTO(q.id(), number++, ExamResults.sectionOf(q), text, key, answered, correct,
                    n == 0 ? 0.0 : round1(correct * 100.0 / n), options));
        }
        return out;
    }

    /** Dense rank by score (desc) among attempted rows, aligned with {@code rows}; null for not attempted. */
    static List<Integer> denseRanks(List<ProgramResultRowDTO> rows) {
        List<Double> distinct = rows.stream().filter(ProgramResultRowDTO::attempted).map(ProgramResultRowDTO::score)
                .filter(java.util.Objects::nonNull).distinct().sorted(java.util.Comparator.reverseOrder()).toList();
        List<Integer> ranks = new ArrayList<>(rows.size());
        for (ProgramResultRowDTO r : rows) {
            ranks.add(r.attempted() && r.score() != null ? distinct.indexOf(r.score()) + 1 : null);
        }
        return ranks;
    }

    /** Section summary row: averages over students whose first attempt has stored answers. */
    record SectionSummary(String section, int questions, Double averageCorrect, Double averagePercent,
                          Integer highest, Integer lowest) {}

    static List<SectionSummary> sectionSummary(List<String> sectionNames, Map<String, Integer> questionsPerSection,
                                               List<ProgramResultRowDTO> rows) {
        List<SectionSummary> out = new ArrayList<>();
        for (String name : sectionNames) {
            int count = questionsPerSection.getOrDefault(name, 0);
            List<Integer> corrects = new ArrayList<>();
            for (ProgramResultRowDTO r : rows) {
                if (r.sections() == null) continue;
                r.sections().stream().filter(s -> s.section().equals(name)).findFirst()
                        .ifPresent(s -> corrects.add(s.correct()));
            }
            if (corrects.isEmpty()) {
                out.add(new SectionSummary(name, count, null, null, null, null));
                continue;
            }
            double avg = corrects.stream().mapToInt(Integer::intValue).average().orElse(0);
            out.add(new SectionSummary(name, count, round1(avg), count == 0 ? 0.0 : round1(avg * 100.0 / count),
                    corrects.stream().max(Integer::compare).orElse(null),
                    corrects.stream().min(Integer::compare).orElse(null)));
        }
        return out;
    }

    /**
     * Roster / registered / attempted counts, average percentage over attempted (1 decimal), highest and lowest
     * score and the number of attempted students with percentage >= 40.
     */
    static ProgramResultsDTO.Summary summarize(List<ProgramResultRowDTO> rows) {
        int registered = 0, attempted = 0, passed = 0;
        double pctSum = 0;
        Double highest = null, lowest = null;
        for (ProgramResultRowDTO r : rows) {
            if (r.registered()) registered++;
            if (!r.attempted()) continue;
            attempted++;
            double pct = r.percentage() == null ? 0 : r.percentage();
            pctSum += pct;
            if (pct >= PASS_PERCENTAGE) passed++;
            if (r.score() != null && (highest == null || r.score() > highest)) highest = r.score();
            if (r.score() != null && (lowest == null || r.score() < lowest)) lowest = r.score();
        }
        Double average = attempted == 0 ? null : round1(pctSum / attempted);
        return new ProgramResultsDTO.Summary(rows.size(), registered, attempted, average, highest, lowest, passed);
    }

    /** Per-group (branch or batch) counts: roster size, attempted, average % of attempted (null if none). */
    record GroupStats(String group, int roster, int attempted, Double averagePercentage) {}

    static List<GroupStats> groupStats(List<ProgramResultRowDTO> rows, Function<ProgramResultRowDTO, String> key) {
        Map<String, List<ProgramResultRowDTO>> groups = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (ProgramResultRowDTO r : rows) {
            String k = key.apply(r);
            groups.computeIfAbsent(k == null || k.isBlank() ? NOT_SET : k.trim(), x -> new ArrayList<>()).add(r);
        }
        List<GroupStats> out = new ArrayList<>();
        for (Map.Entry<String, List<ProgramResultRowDTO>> g : groups.entrySet()) {
            ProgramResultsDTO.Summary s = summarize(g.getValue());
            out.add(new GroupStats(g.getKey(), s.rosterSize(), s.attempted(), s.averagePercentage()));
        }
        return out;
    }

    /** ISO-8601 timestamp → "dd-MM-yyyy HH:mm" in IST; blank for null, the raw text if it can't be parsed. */
    static String formatTime(String iso) {
        if (iso == null || iso.isBlank()) return "";
        try {
            return OffsetDateTime.parse(iso).atZoneSameInstant(REPORT_ZONE).format(REPORT_TIME);
        } catch (DateTimeParseException e) {
            return iso;
        }
    }

    // ══ Workbooks ═════════════════════════════════════════════════════════

    /** Results workbook: sheet "Results" (title rows + one row per roster student) and sheet "Summary". */
    static byte[] resultsWorkbook(String programName, ProgramResultsDTO results, OffsetDateTime generatedAt) {
        try (XSSFWorkbook wb = new XSSFWorkbook()) {
            CellStyle bold = boldStyle(wb);
            ProgramResultsDTO.Assessment exam = results.assessment();
            String generated = formatTime(generatedAt.toString());

            Sheet sheet = wb.createSheet("Results");
            ColumnWidths widths = new ColumnWidths();
            Row title = sheet.createRow(0);
            setText(title, 0, programName + " - " + nullToEmpty(exam.title()), bold, null);
            Row info = sheet.createRow(1);
            setText(info, 0, "Exam date: " + (isBlank(exam.date()) ? "-" : exam.date())
                    + "   Duration: " + exam.duration() + " min"
                    + "   Questions: " + exam.questionCount()
                    + "   Marking: " + markingText(exam)
                    + "   Generated: " + generated + " IST", null, null);

            int headerRow = 3;
            List<String> sectionNames = results.sectionNames() == null ? List.of() : results.sectionNames();
            Map<String, Integer> sectionTotals = sectionTotals(results);
            List<String> headers = new ArrayList<>(RESULT_HEADERS);
            for (String name : sectionNames) headers.add(name + " (/" + sectionTotals.getOrDefault(name, 0) + ")");
            writeHeader(sheet.createRow(headerRow), headers, bold, widths);
            List<Integer> ranks = denseRanks(results.rows());
            int i = 0;
            for (ProgramResultRowDTO r : results.rows()) {
                Row row = sheet.createRow(headerRow + 1 + i);
                int c = 0;
                setNumber(row, c++, ranks.get(i), widths);
                setNumber(row, c++, i + 1, widths);
                setText(row, c++, r.rollNumber(), null, widths);
                setText(row, c++, r.name(), null, widths);
                setText(row, c++, r.branch(), null, widths);
                setText(row, c++, r.batch(), null, widths);
                setText(row, c++, r.email(), null, widths);
                setText(row, c++, yesNo(r.registered()), null, widths);
                setText(row, c++, yesNo(r.attempted()), null, widths);
                setNumber(row, c++, r.score(), widths);
                setNumber(row, c++, r.rightAnswers(), widths);
                setNumber(row, c++, r.wrongAnswers(), widths);
                setNumber(row, c++, r.unanswered(), widths);
                setNumber(row, c++, r.totalQuestions(), widths);
                setNumber(row, c++, r.percentage(), widths);
                setText(row, c++, formatTime(r.submittedAt()), null, widths);
                setNumber(row, c++, r.attempts(), widths);
                for (String name : sectionNames) {
                    Integer correct = null;
                    if (r.attempted() && r.sections() != null) {
                        correct = r.sections().stream().filter(x -> x.section().equals(name))
                                .map(SectionScoreDTO::correct).findFirst().orElse(null);
                    }
                    setNumber(row, c++, correct, widths);
                }
                i++;
            }
            sheet.createFreezePane(0, headerRow + 1);
            widths.apply(sheet);

            writeSummarySheet(wb, bold, programName, results, generated);
            writeSectionSummarySheet(wb, bold, results);
            writeQuestionAnalysisSheet(wb, bold, results);
            return toBytes(wb);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void writeSummarySheet(Workbook wb, CellStyle bold, String programName,
                                          ProgramResultsDTO results, String generated) {
        Sheet sheet = wb.createSheet("Summary");
        ColumnWidths widths = new ColumnWidths();
        ProgramResultsDTO.Summary s = results.summary();
        ProgramResultsDTO.Assessment exam = results.assessment();
        int r = 0;
        r = pair(sheet, r, "Program", programName, bold, widths);
        r = pair(sheet, r, "Exam", exam.title(), bold, widths);
        r = pair(sheet, r, "Exam date", isBlank(exam.date()) ? "-" : exam.date(), bold, widths);
        r = pair(sheet, r, "Duration (min)", exam.duration(), bold, widths);
        r = pair(sheet, r, "Total questions", exam.questionCount(), bold, widths);
        r = pair(sheet, r, "Maximum marks", exam.maxScore(), bold, widths);
        r = pair(sheet, r, "Marking", markingText(exam), bold, widths);
        r = pair(sheet, r, "Roster size", s.rosterSize(), bold, widths);
        r = pair(sheet, r, "Registered", s.registered(), bold, widths);
        r = pair(sheet, r, "Attempted", s.attempted(), bold, widths);
        r = pair(sheet, r, "Registered, not attempted", s.registered() - s.attempted(), bold, widths);
        r = pair(sheet, r, "Not registered", s.rosterSize() - s.registered(), bold, widths);
        r = pair(sheet, r, "Average percentage", s.averagePercentage(), bold, widths);
        r = pair(sheet, r, "Highest score", s.highestScore(), bold, widths);
        r = pair(sheet, r, "Lowest score", s.lowestScore(), bold, widths);
        r = pair(sheet, r, "Passed (>= 40%)", s.passCount(), bold, widths);
        r = pair(sheet, r, "Generated (IST)", generated, bold, widths);

        r = groupTable(sheet, r + 1, "Branch", groupStats(results.rows(), ProgramResultRowDTO::branch), bold, widths);
        groupTable(sheet, r + 1, "Batch", groupStats(results.rows(), ProgramResultRowDTO::batch), bold, widths);
        widths.apply(sheet);
    }

    /** Section name → number of questions, from the question stats (or the rows' section totals). */
    static Map<String, Integer> sectionTotals(ProgramResultsDTO results) {
        Map<String, Integer> totals = new LinkedHashMap<>();
        if (results.questionStats() != null && !results.questionStats().isEmpty()) {
            for (QuestionStatDTO q : results.questionStats()) totals.merge(q.section(), 1, Integer::sum);
            return totals;
        }
        for (ProgramResultRowDTO r : results.rows()) {
            if (r.sections() == null) continue;
            for (SectionScoreDTO s : r.sections()) totals.putIfAbsent(s.section(), s.total());
        }
        return totals;
    }

    private static void writeSectionSummarySheet(Workbook wb, CellStyle bold, ProgramResultsDTO results) {
        Sheet sheet = wb.createSheet("Section Summary");
        ColumnWidths widths = new ColumnWidths();
        writeHeader(sheet.createRow(0), List.of("Section", "Questions", "Average Correct", "Average %", "Highest",
                "Lowest"), bold, widths);
        List<String> names = results.sectionNames() == null ? List.of() : results.sectionNames();
        int r = 1;
        for (SectionSummary s : sectionSummary(names, sectionTotals(results), results.rows())) {
            Row row = sheet.createRow(r++);
            setText(row, 0, s.section(), null, widths);
            setNumber(row, 1, s.questions(), widths);
            setNumber(row, 2, s.averageCorrect(), widths);
            setNumber(row, 3, s.averagePercent(), widths);
            setNumber(row, 4, s.highest(), widths);
            setNumber(row, 5, s.lowest(), widths);
        }
        sheet.createFreezePane(0, 1);
        widths.apply(sheet);
    }

    private static void writeQuestionAnalysisSheet(Workbook wb, CellStyle bold, ProgramResultsDTO results) {
        Sheet sheet = wb.createSheet("Question Analysis");
        ColumnWidths widths = new ColumnWidths();
        writeHeader(sheet.createRow(0), List.of("Q No", "Section", "Question", "Correct Option", "% Correct",
                "A", "B", "C", "D", "Skipped"), bold, widths);
        int r = 1;
        for (QuestionStatDTO q : results.questionStats() == null ? List.<QuestionStatDTO>of() : results.questionStats()) {
            Row row = sheet.createRow(r++);
            setNumber(row, 0, q.number(), widths);
            setText(row, 1, q.section(), null, widths);
            setText(row, 2, q.text(), null, widths);
            setText(row, 3, q.correctAnswer(), null, widths);
            setNumber(row, 4, q.correctPercent(), widths);
            int c = 5;
            for (String o : List.of("A", "B", "C", "D", "skipped")) {
                setNumber(row, c++, q.optionCounts() == null ? null : q.optionCounts().get(o), widths);
            }
        }
        sheet.createFreezePane(0, 1);
        widths.apply(sheet);
    }

    private static int groupTable(Sheet sheet, int r, String label, List<GroupStats> stats, CellStyle bold, ColumnWidths widths) {
        writeHeader(sheet.createRow(r++), List.of(label, "Roster", "Attempted", "Average %"), bold, widths);
        for (GroupStats g : stats) {
            Row row = sheet.createRow(r++);
            setText(row, 0, g.group(), null, widths);
            setNumber(row, 1, g.roster(), widths);
            setNumber(row, 2, g.attempted(), widths);
            setNumber(row, 3, g.averagePercentage(), widths);
        }
        return r;
    }

    /** "+1 per correct, -0.25 per wrong (max 50)" or "+10 per correct, no negative marking (max 500)". */
    static String markingText(ProgramResultsDTO.Assessment exam) {
        String max = " (max " + plain(exam.maxScore()) + ")";
        return "+" + plain(exam.marksPerCorrect()) + " per correct, "
                + (exam.negativeMarksPerWrong() > 0 ? "-" + plain(exam.negativeMarksPerWrong()) + " per wrong"
                : "no negative marking") + max;
    }

    private static String plain(double v) {
        return java.math.BigDecimal.valueOf(v).stripTrailingZeros().toPlainString();
    }

    private static int pair(Sheet sheet, int r, String label, Object value, CellStyle bold, ColumnWidths widths) {
        Row row = sheet.createRow(r);
        setText(row, 0, label, bold, widths);
        if (value instanceof Number n) setNumber(row, 1, n, widths);
        else setText(row, 1, value == null ? "-" : value.toString(), null, widths);
        return r + 1;
    }

    /** Student list workbook: sheet "Students", one row per roster student. */
    static byte[] studentsWorkbook(List<RosterStatusRow> students) {
        try (XSSFWorkbook wb = new XSSFWorkbook()) {
            CellStyle bold = boldStyle(wb);
            Sheet sheet = wb.createSheet("Students");
            ColumnWidths widths = new ColumnWidths();
            writeHeader(sheet.createRow(0), STUDENT_HEADERS, bold, widths);
            int r = 1;
            for (RosterStatusRow s : students) {
                Row row = sheet.createRow(r++);
                int c = 0;
                setText(row, c++, s.rollNumber(), null, widths);
                setText(row, c++, s.name(), null, widths);
                setText(row, c++, s.branch(), null, widths);
                setText(row, c++, s.batch(), null, widths);
                setText(row, c++, s.email(), null, widths);
                setText(row, c++, yesNo(s.registered()), null, widths);
                setText(row, c++, formatTime(s.registeredAt()), null, widths);
                setText(row, c, yesNo(s.inHall()), null, widths);
            }
            sheet.createFreezePane(0, 1);
            widths.apply(sheet);
            return toBytes(wb);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    // ── Cell helpers ──────────────────────────────────────────────────────

    private static CellStyle boldStyle(Workbook wb) {
        Font font = wb.createFont();
        font.setBold(true);
        CellStyle style = wb.createCellStyle();
        style.setFont(font);
        return style;
    }

    private static void writeHeader(Row row, List<String> headers, CellStyle bold, ColumnWidths widths) {
        for (int c = 0; c < headers.size(); c++) setText(row, c, headers.get(c), bold, widths);
    }

    private static void setText(Row row, int col, String value, CellStyle style, ColumnWidths widths) {
        Cell cell = row.createCell(col);
        String v = value == null ? "" : value;
        cell.setCellValue(v);
        if (style != null) cell.setCellStyle(style);
        if (widths != null) widths.track(col, v.length());
    }

    private static void setNumber(Row row, int col, Number value, ColumnWidths widths) {
        Cell cell = row.createCell(col);
        if (value == null) {
            cell.setBlank();
            return;
        }
        cell.setCellValue(value.doubleValue());
        String shown = value instanceof Double d && d % 1 != 0 ? value.toString() : String.valueOf(value.longValue());
        widths.track(col, shown.length());
    }

    private static byte[] toBytes(Workbook wb) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        wb.write(out);
        return out.toByteArray();
    }

    /**
     * Column widths from the longest text written to each column. Computed instead of Sheet.autoSizeColumn,
     * which needs AWT font metrics and can fail on headless servers without fonts.
     */
    private static final class ColumnWidths {
        private final Map<Integer, Integer> max = new TreeMap<>();

        void track(int col, int length) {
            max.merge(col, length, Math::max);
        }

        void apply(Sheet sheet) {
            for (Map.Entry<Integer, Integer> e : max.entrySet()) {
                int chars = Math.min(80, Math.max(8, e.getValue() + 2));
                sheet.setColumnWidth(e.getKey(), chars * 256);
            }
        }
    }

    private static String yesNo(boolean b) {
        return b ? "Yes" : "No";
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }
}
